package main

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"time"
)

const clientID = "app_EMoamEEZ73f0CkXaXp7hrann"
const redirect = "http://localhost:1455/auth/callback"

func randomURL() (string, error) {
	b := make([]byte, 32)
	_, e := rand.Read(b)
	return base64.RawURLEncoding.EncodeToString(b), e
}
func authorization(state, verifier string) string {
	digest := sha256.Sum256([]byte(verifier))
	q := url.Values{"client_id": {clientID}, "response_type": {"code"}, "redirect_uri": {redirect}, "scope": {"openid profile email offline_access"}, "code_challenge": {base64.RawURLEncoding.EncodeToString(digest[:])}, "code_challenge_method": {"S256"}, "state": {state}, "originator": {"exceed-browser"}, "id_token_add_organizations": {"true"}, "codex_cli_simplified_flow": {"true"}}
	return "https://auth.openai.com/oauth/authorize?" + q.Encode()
}

type authorizationResult struct {
	code   string
	denied bool
}

func callback(state string, done chan<- authorizationResult) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("Referrer-Policy", "no-referrer")
		w.Header().Set("Content-Type", "text/plain; charset=utf-8")
		if r.Method != http.MethodGet || r.Host != "localhost:1455" || r.URL.Path != "/auth/callback" {
			http.NotFound(w, r)
			return
		}
		q := r.URL.Query()
		if subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(state)) != 1 {
			http.Error(w, "로그인 요청을 확인할 수 없습니다.", http.StatusForbidden)
			return
		}
		result := authorizationResult{q.Get("code"), q.Get("error") != ""}
		if !result.denied && (result.code == "" || len(result.code) > 4096) {
			http.Error(w, "로그인 코드가 없습니다.", 400)
			return
		}
		select {
		case done <- result:
			fmt.Fprint(w, "Exceed Browser로 돌아가 연결 결과를 확인하세요. 이 창을 닫아도 됩니다.")
		default:
			http.Error(w, "이미 처리한 로그인입니다.", 409)
		}
	}
}
func (s *service) login(ctx context.Context, r request) (any, error) {
	if r.Provider != "" && r.Provider != "chatgpt" {
		return nil, errors.New("ChatGPT 계정 로그인을 선택하세요.")
	}
	listener, e := net.Listen("tcp4", "127.0.0.1:1455")
	if e != nil {
		return nil, errors.New("로그인용 포트 1455가 사용 중입니다. 다른 ChatGPT 로그인 창을 닫고 다시 시도하세요.")
	}
	defer listener.Close()
	stateKey, e := randomURL()
	if e != nil {
		return nil, e
	}
	verifier, e := randomURL()
	if e != nil {
		return nil, e
	}
	var epoch int
	if e = s.store.transaction(ctx, func(st *state) (bool, error) { epoch = st.LoginEpoch; return false, nil }); e != nil {
		return nil, e
	}
	result := make(chan authorizationResult, 1)
	server := &http.Server{Handler: callback(stateKey, result), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 10 * time.Second, MaxHeaderBytes: 8192}
	exited := make(chan error, 1)
	go func() { exited <- server.Serve(listener) }()
	defer server.Close()
	if e := openAuthorization(authorization(stateKey, verifier)); e != nil {
		return nil, e
	}
	select {
	case <-ctx.Done():
		return nil, errors.New("로그인이 취소되었거나 시간이 초과되었습니다.")
	case <-exited:
		return nil, errors.New("로그인 콜백이 중단되었습니다.")
	case res := <-result:
		if res.denied {
			return nil, errors.New("로그인이 취소되었습니다.")
		}
		tokens, e := s.exchange(ctx, url.Values{"grant_type": {"authorization_code"}, "code": {res.code}, "redirect_uri": {redirect}, "code_verifier": {verifier}}, oauthToken{})
		if e != nil {
			return nil, e
		}
		models := s.accountModels(ctx, tokens)
		var status any
		e = s.store.transaction(ctx, func(st *state) (bool, error) {
			if st.LoginEpoch != epoch {
				return false, errors.New("로그아웃되어 연결을 취소했습니다.")
			}
			if len(models) > 0 && !slices.Contains(models, st.Models["chatgpt"]) {
				st.Models["chatgpt"] = models[0]
			}
			st.OAuth = tokens
			st.Provider = "chatgpt"
			st.LoginEpoch++
			status = st.status()
			return true, nil
		})
		return status, e
	}
}

type claims struct {
	Expires int64  `json:"exp"`
	Account string `json:"chatgpt_account_id"`
	Auth    struct {
		Account string `json:"chatgpt_account_id"`
	} `json:"https://api.openai.com/auth"`
	Organizations []struct {
		ID string `json:"id"`
	} `json:"organizations"`
}

// Claims are metadata from the trusted issuer's token response, not an authorization decision.
func readClaims(jwt string) claims {
	var c claims
	parts := strings.Split(jwt, ".")
	if len(parts) != 3 {
		return c
	}
	raw, e := base64.RawURLEncoding.DecodeString(parts[1])
	if e == nil {
		_ = json.Unmarshal(raw, &c)
	}
	return c
}
func (s *service) exchange(ctx context.Context, q url.Values, prior oauthToken) (oauthToken, error) {
	ctx, cancel := context.WithTimeout(ctx, 25*time.Second)
	defer cancel()
	q.Set("client_id", clientID)
	req, e := http.NewRequestWithContext(ctx, "POST", s.tokenURL, strings.NewReader(q.Encode()))
	if e != nil {
		return oauthToken{}, e
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	resp, e := s.client.Do(req)
	if e != nil {
		return oauthToken{}, errors.New("ChatGPT 인증 서버에 연결하지 못했습니다.")
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return oauthToken{}, fmt.Errorf("ChatGPT 인증 오류 (HTTP %d). 설정에서 다시 로그인하세요.", resp.StatusCode)
	}
	var wire struct {
		Access  string `json:"access_token"`
		Refresh string `json:"refresh_token"`
		IDToken string `json:"id_token"`
		Expires int64  `json:"expires_in"`
	}
	if e := json.NewDecoder(io.LimitReader(resp.Body, 256*1024)).Decode(&wire); e != nil || wire.Access == "" {
		return oauthToken{}, errors.New("인증 서버의 응답이 올바르지 않습니다.")
	}
	tok := prior
	tok.Access = wire.Access
	if wire.Refresh != "" {
		tok.Refresh = wire.Refresh
	}
	if tok.Refresh == "" {
		return oauthToken{}, errors.New("갱신 토큰이 없습니다. 다시 로그인하세요.")
	}
	access := readClaims(wire.Access)
	id := readClaims(wire.IDToken)
	for _, c := range []claims{id, access} {
		account := c.Account
		if account == "" {
			account = c.Auth.Account
		}
		if account == "" && len(c.Organizations) > 0 {
			account = c.Organizations[0].ID
		}
		if account != "" {
			tok.Account = account
			break
		}
	}
	switch {
	case wire.Expires > 0 && wire.Expires <= 60*60*24*90:
		tok.Expires = time.Now().Add(time.Duration(wire.Expires) * time.Second)
	case access.Expires > 0:
		tok.Expires = time.Unix(access.Expires, 0)
	default:
		tok.Expires = time.Now().Add(30 * time.Minute)
	}
	return tok, nil
}
