package main

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestVaultRoundTripAndLogout(t *testing.T) {
	dir := t.TempDir()
	s := newService(&vault{dir})
	ctx := context.Background()
	const key = "fixture-api-credential"
	_, e := s.settings(ctx, request{Type: "configure", Provider: "openai", APIKey: key, Model: "custom-model"})
	if e != nil {
		t.Fatal(e)
	}
	file, e := os.ReadFile(filepath.Join(dir, "vault.bin"))
	if e != nil || bytes.Contains(file, []byte(key)) {
		t.Fatal("unencrypted or absent vault", e)
	}
	fresh := newService(&vault{dir})
	status, e := fresh.settings(ctx, request{Type: "status"})
	if e != nil {
		t.Fatal(e)
	}
	raw, _ := json.Marshal(status)
	if bytes.Contains(raw, []byte(key)) || !bytes.Contains(raw, []byte("custom-model")) {
		t.Fatalf("unexpected public status: %s", raw)
	}
	conn, e := fresh.connection(ctx, nil)
	if e != nil || conn.credential != key || conn.model != "custom-model" {
		t.Fatal("credential did not round trip", e)
	}
	_, e = fresh.settings(ctx, request{Type: "configure", Provider: "openai", Model: "http://invalid"})
	if e == nil {
		t.Fatal("invalid model accepted")
	}
	if _, e = fresh.settings(ctx, request{Type: "logout", Provider: "openai"}); e != nil {
		t.Fatal(e)
	}
	if _, e = s.connection(ctx, nil); e == nil {
		t.Fatal("logged-out key remained available")
	}
}

func TestRefreshRotatesOnlyOnceAcrossPorts(t *testing.T) {
	var calls atomic.Int32
	endpoint := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls.Add(1)
		if r.FormValue("refresh_token") != "old-refresh" || r.FormValue("client_id") != clientID {
			t.Error("wrong refresh exchange")
		}
		jwt := "a." + base64.RawURLEncoding.EncodeToString([]byte(`{"https://api.openai.com/auth":{"chatgpt_account_id":"work-account"}}`)) + ".b"
		fmt.Fprintf(w, `{"access_token":"new-access","refresh_token":"new-refresh","id_token":%q,"expires_in":3600}`, jwt)
	}))
	defer endpoint.Close()
	v := &vault{t.TempDir()}
	ctx := context.Background()
	if err := v.transaction(ctx, func(st *state) (bool, error) {
		st.OAuth = oauthToken{Access: "old-access", Refresh: "old-refresh", Expires: time.Now().Add(-time.Hour)}
		return true, nil
	}); err != nil {
		t.Fatal(err)
	}
	results := make(chan error, 4)
	for i := 0; i < 4; i++ {
		go func() {
			s := newService(&vault{v.dir})
			s.tokenURL = endpoint.URL
			c, e := s.connection(ctx, nil)
			if e == nil && (c.account != "work-account" || c.credential != "new-access") {
				e = fmt.Errorf("wrong refreshed credentials")
			}
			results <- e
		}()
	}
	for i := 0; i < 4; i++ {
		if e := <-results; e != nil {
			t.Fatal(e)
		}
	}
	if calls.Load() != 1 {
		t.Fatalf("refresh called %d times", calls.Load())
	}
	e := v.transaction(ctx, func(st *state) (bool, error) {
		if st.OAuth.Refresh != "new-refresh" {
			t.Error("refresh rotation not persisted")
		}
		return false, nil
	})
	if e != nil {
		t.Fatal(e)
	}
}

func TestCallbackRejectsWrongStateWithoutConsumingLogin(t *testing.T) {
	ready := make(chan authorizationResult, 1)
	handler := callback("nonce", ready)
	for _, tc := range []struct {
		uri    string
		status int
	}{{"http://localhost:1455/auth/callback?state=wrong&code=bad", 403}, {"http://example.org/auth/callback?state=nonce&code=bad", 404}, {"http://localhost:1455/auth/callback?state=nonce&code=good", 200}} {
		rec := httptest.NewRecorder()
		handler(rec, httptest.NewRequest("GET", tc.uri, nil))
		if rec.Code != tc.status {
			t.Fatalf("received %d", rec.Code)
		}
	}
	if res := <-ready; res.code != "good" {
		t.Fatal("accepted a mismatched callback")
	}
	addr, e := url.Parse(authorization("nonce", "verifier"))
	if e != nil || addr.Host != "auth.openai.com" || addr.Query().Get("code_challenge_method") != "S256" || addr.Query().Get("code_verifier") != "" {
		t.Fatal("bad PKCE URL")
	}
}

type roundTrip func(*http.Request) (*http.Response, error)

func (rt roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return rt(r) }
func TestProviderDispatch(t *testing.T) {
	for _, provider := range []string{"openai", "chatgpt", "anthropic", "gemini"} {
		t.Run(provider, func(t *testing.T) {
			s := newService(&vault{t.TempDir()})
			ctx := context.Background()
			e := s.store.transaction(ctx, func(st *state) (bool, error) {
				st.Provider = provider
				st.Keys[provider] = "fixture"
				st.OAuth = oauthToken{Access: "fixture", Refresh: "refresh", Expires: time.Now().Add(time.Hour), Account: "account"}
				return true, nil
			})
			if e != nil {
				t.Fatal(e)
			}
			s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
				payload, e := io.ReadAll(r.Body)
				if e != nil || !bytes.Contains(payload, []byte("system-prompt")) || !bytes.Contains(payload, []byte("user-input")) {
					t.Fatal("incorrect payload")
				}
				body := ""
				switch provider {
				case "chatgpt", "openai":
					if r.Header.Get("Authorization") != "Bearer fixture" {
						t.Fatal("bearer")
					}
					if provider == "chatgpt" && (r.URL.Host != "chatgpt.com" || r.Header.Get("ChatGPT-Account-Id") != "account") {
						t.Fatal("incorrect account route")
					}
					body = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"answer\"}\n\ndata: {\"type\":\"response.completed\"}\n\n"
				case "anthropic":
					if r.URL.Host != "api.anthropic.com" || r.Header.Get("x-api-key") != "fixture" {
						t.Fatal("anthropic headers")
					}
					body = `{"content":[{"type":"thinking","text":"hidden"},{"type":"text","text":"answer"}]}`
				case "gemini":
					if r.URL.Host != "generativelanguage.googleapis.com" || r.Header.Get("x-goog-api-key") != "fixture" {
						t.Fatal("gemini headers")
					}
					body = `{"candidates":[{"content":{"parts":[{"text":"hidden","thought":true},{"text":"answer"}]}}]}`
				}
				return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(body)), Header: make(http.Header)}, nil
			})
			res, e := s.generate(ctx, request{System: "system-prompt", Input: "user-input"})
			if e != nil || res.(object)["text"] != "answer" {
				t.Fatal("wrong model result", res, e)
			}
		})
	}
}
func TestStreamFailClosed(t *testing.T) {
	_, e := readAnswer("openai", strings.NewReader("data: {\"type\":\"response.output_text.delta\",\"delta\":\"half\"}\n"))
	if e == nil {
		t.Fatal("accepted truncated response")
	}
}

func TestNativePortCancellation(t *testing.T) {
	ctx := context.Background()
	s := newService(&vault{t.TempDir()})
	_, e := s.settings(ctx, request{Type: "configure", Provider: "openai", APIKey: "test"})
	if e != nil {
		t.Fatal(e)
	}
	started := make(chan struct{})
	s.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		close(started)
		<-r.Context().Done()
		return nil, r.Context().Err()
	})
	reader, writer := io.Pipe()
	responses, output := io.Pipe()
	finished := make(chan struct{})
	go func() { serve(s, reader, output); output.Close(); close(finished) }()
	send := func(data string) {
		header := make([]byte, 4)
		binary.LittleEndian.PutUint32(header, uint32(len(data)))
		if _, err := writer.Write(append(header, []byte(data)...)); err != nil {
			t.Fatal(err)
		}
	}
	send(`{"id":"work","type":"generate","system":"role","input":"test"}`)
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("model did not start")
	}
	send(`{"id":"cancel","type":"cancel","targetId":"work"}`)
	byID := map[string]reply{}
	for i := 0; i < 2; i++ {
		var n uint32
		if e = binary.Read(responses, binary.LittleEndian, &n); e != nil {
			t.Fatal(e)
		}
		data := make([]byte, n)
		if _, e = io.ReadFull(responses, data); e != nil {
			t.Fatal(e)
		}
		var r reply
		if e = json.Unmarshal(data, &r); e != nil {
			t.Fatal(e)
		}
		byID[r.ID] = r
	}
	if !byID["cancel"].OK || byID["work"].OK || byID["work"].Error == "" {
		t.Fatal("unexpected cancellation replies", byID)
	}
	writer.Close()
	<-finished
}
