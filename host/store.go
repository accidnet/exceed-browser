package main

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"time"
)

type oauthToken struct {
	Access  string
	Refresh string
	Account string
	Expires time.Time
}

type state struct {
	Provider   string
	Models     map[string]string
	Keys       map[string]string
	OAuth      oauthToken
	LoginEpoch int
}

var defaults = map[string]string{"chatgpt": "gpt-6.2-sol", "openai": "gpt-5.4-mini", "anthropic": "claude-sonnet-4-6", "gemini": "gemini-flash-latest"}
var modelID = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$`)

func initial() state {
	m := map[string]string{}
	for k, v := range defaults {
		m[k] = v
	}
	return state{Provider: "chatgpt", Models: m, Keys: map[string]string{}}
}
func (st state) status() any {
	connected := map[string]bool{}
	for p := range defaults {
		connected[p] = st.Keys[p] != ""
	}
	connected["chatgpt"] = st.OAuth.Access != ""
	return map[string]any{"provider": st.Provider, "model": st.Models[st.Provider], "models": st.Models, "connected": connected}
}

type vault struct{ dir string }

func newVault() (*vault, error) {
	d, e := os.UserConfigDir()
	if runtime.GOOS == "windows" {
		d, e = os.UserCacheDir()
	}
	if e != nil {
		return nil, e
	}
	return &vault{filepath.Join(d, "ExceedBrowser", "AI")}, nil
}

// Each native port spawns its own process. Serialize read/modify/write and OAuth
// refresh across all ports with a kernel lock released even when a process exits.
func (v *vault) transaction(ctx context.Context, fn func(*state) (bool, error)) error {
	if err := os.MkdirAll(v.dir, 0700); err != nil {
		return errors.New("설정 폴더를 열 수 없습니다.")
	}
	lock, err := os.OpenFile(filepath.Join(v.dir, "vault.lock"), os.O_RDWR|os.O_CREATE, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	for {
		if err := ctx.Err(); err != nil {
			return err
		}
		locked, err := tryLock(lock)
		if err != nil {
			return err
		}
		if locked {
			break
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(40 * time.Millisecond):
		}
	}
	name := filepath.Join(v.dir, "vault.bin")
	st := initial()
	buf, err := os.ReadFile(name)
	if err == nil {
		raw, err := unseal(buf)
		if err != nil {
			return errors.New("저장된 자격 증명을 복호화하지 못했습니다.")
		}
		if err := json.Unmarshal(raw, &st); err != nil || st.Keys == nil || st.Models == nil {
			return errors.New("저장된 설정을 읽지 못했습니다.")
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	changed, err := fn(&st)
	if err != nil || !changed {
		return err
	}
	if err := ctx.Err(); err != nil {
		return err
	}
	raw, err := json.Marshal(st)
	if err != nil {
		return err
	}
	sealed, err := seal(raw)
	if err != nil {
		return errors.New("자격 증명을 안전하게 저장하지 못했습니다.")
	}
	tmp, err := os.CreateTemp(v.dir, "vault-*.tmp")
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if _, err = tmp.Write(sealed); err == nil {
		err = tmp.Sync()
	}
	closeErr := tmp.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(tmp.Name(), name)
}

func (s *service) settings(ctx context.Context, r request) (any, error) {
	var result any
	err := s.store.transaction(ctx, func(st *state) (bool, error) {
		if r.Type != "status" {
			if _, ok := defaults[r.Provider]; !ok {
				return false, errors.New("공급자를 선택하세요.")
			}
		}
		switch r.Type {
		case "configure":
			if r.Model != "" {
				if !modelID.MatchString(r.Model) {
					return false, errors.New("모델 ID가 올바르지 않습니다.")
				}
				st.Models[r.Provider] = r.Model
			}
			if r.APIKey != "" {
				key := strings.TrimSpace(r.APIKey)
				if r.Provider == "chatgpt" || len(key) == 0 || len(key) > 4096 || strings.ContainsAny(key, "\r\n\t ") {
					return false, errors.New("API 키를 확인하세요.")
				}
				st.Keys[r.Provider] = key
			}
			st.Provider = r.Provider
		case "logout":
			delete(st.Keys, r.Provider)
			if r.Provider == "chatgpt" {
				st.OAuth = oauthToken{}
				st.LoginEpoch++
			}
		}
		result = st.status()
		return r.Type != "status", nil
	})
	return result, err
}
