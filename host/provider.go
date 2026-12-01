package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type connection struct{ provider, model, credential, account string }

func (s *service) connection(ctx context.Context, previous *connection) (connection, error) {
	var c connection
	e := s.store.transaction(ctx, func(st *state) (bool, error) {
		c = connection{provider: st.Provider, model: st.Models[st.Provider], credential: st.Keys[st.Provider]}
		if previous != nil && (previous.provider != c.provider || previous.model != c.model) {
			return false, errors.New("모델 설정이 바뀌었습니다. 작업을 다시 시작하세요.")
		}
		if c.provider != "chatgpt" {
			if c.credential == "" {
				return false, errors.New("설정에서 모델 API 키를 연결하세요.")
			}
			return false, nil
		}
		tok := st.OAuth
		if tok.Access == "" {
			return false, errors.New("설정에서 ChatGPT에 로그인하세요.")
		}
		refresh := time.Until(tok.Expires) < time.Minute || (previous != nil && tok.Access == previous.credential)
		if refresh {
			newer, err := s.exchange(ctx, url.Values{"grant_type": {"refresh_token"}, "refresh_token": {tok.Refresh}}, tok)
			if err != nil {
				return false, err
			}
			st.OAuth = newer
			tok = newer
		}
		c.credential = tok.Access
		c.account = tok.Account
		return refresh, nil
	})
	return c, e
}

type object = map[string]any

func buildCall(ctx context.Context, c connection, r request) (*http.Request, error) {
	var endpoint string
	var payload object
	h := http.Header{"Content-Type": {"application/json"}}
	switch c.provider {
	case "chatgpt", "openai":
		endpoint = "https://api.openai.com/v1/responses"
		if c.provider == "chatgpt" {
			endpoint = "https://chatgpt.com/backend-api/codex/responses"
			if c.account != "" {
				h.Set("ChatGPT-Account-Id", c.account)
			}
		}
		h.Set("Authorization", "Bearer "+c.credential)
		h.Set("Accept", "text/event-stream")
		payload = object{"model": c.model, "instructions": r.System, "input": []object{{"role": "user", "content": []object{{"type": "input_text", "text": r.Input}}}}, "stream": true, "store": false}
	case "anthropic":
		endpoint = "https://api.anthropic.com/v1/messages"
		h.Set("x-api-key", c.credential)
		h.Set("anthropic-version", "2023-06-01")
		payload = object{"model": c.model, "system": r.System, "max_tokens": 4096, "messages": []object{{"role": "user", "content": r.Input}}}
	case "gemini":
		endpoint = "https://generativelanguage.googleapis.com/v1beta/models/" + url.PathEscape(c.model) + ":generateContent"
		h.Set("x-goog-api-key", c.credential)
		payload = object{"systemInstruction": object{"parts": []object{{"text": r.System}}}, "contents": []object{{"role": "user", "parts": []object{{"text": r.Input}}}}}
	default:
		return nil, errors.New("지원하지 않는 공급자입니다.")
	}
	raw, e := json.Marshal(payload)
	if e != nil {
		return nil, e
	}
	req, e := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewReader(raw))
	if e == nil {
		req.Header = h
	}
	return req, e
}

func (s *service) generate(ctx context.Context, r request) (any, error) {
	if strings.TrimSpace(r.System) == "" || strings.TrimSpace(r.Input) == "" || len(r.System)+len(r.Input) > 600*1024 {
		return nil, errors.New("모델 입력 크기 또는 형식이 올바르지 않습니다.")
	}
	c, e := s.connection(ctx, nil)
	if e != nil {
		return nil, e
	}
	for attempt := 0; attempt < 2; attempt++ {
		req, e := buildCall(ctx, c, r)
		if e != nil {
			return nil, e
		}
		resp, e := s.client.Do(req)
		if e != nil {
			if ctx.Err() != nil {
				return nil, errors.New("작업이 취소되었거나 응답 시간이 초과되었습니다.")
			}
			return nil, errors.New("모델 서버에 연결하지 못했습니다. 네트워크 상태를 확인하세요.")
		}
		if c.provider == "chatgpt" && resp.StatusCode == 401 && attempt == 0 {
			resp.Body.Close()
			c, e = s.connection(ctx, &c)
			if e != nil {
				return nil, e
			}
			continue
		}
		defer resp.Body.Close()
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("%s 모델 요청 실패 (HTTP %d). 계정의 모델 사용 권한, 모델 ID 및 사용량을 확인하세요.", c.provider, resp.StatusCode)
		}
		text, e := readAnswer(c.provider, io.LimitReader(resp.Body, 4*1024*1024))
		if e != nil {
			return nil, e
		}
		if len(text) > 256*1024 || strings.TrimSpace(text) == "" {
			return nil, errors.New("모델이 유효한 응답을 반환하지 않았습니다.")
		}
		return object{"text": text}, nil
	}
	return nil, errors.New("ChatGPT 인증이 만료되었습니다. 다시 로그인하세요.")
}

type textBlock struct {
	Type, Text string
	Thought    bool
}
type content struct{ Content []textBlock }
type resultEvent struct {
	Type     string
	Delta    string
	Response struct{ Output []content }
}

func readAnswer(provider string, body io.Reader) (string, error) {
	if provider == "chatgpt" || provider == "openai" {
		var text strings.Builder
		lines := bufio.NewScanner(body)
		lines.Buffer(make([]byte, 8192), 2*1024*1024)
		for lines.Scan() {
			line := lines.Text()
			if !strings.HasPrefix(line, "data:") {
				continue
			}
			data := strings.TrimSpace(line[5:])
			if data == "[DONE]" {
				continue
			}
			var ev resultEvent
			if e := json.Unmarshal([]byte(data), &ev); e != nil {
				return "", errors.New("모델 스트림 형식이 올바르지 않습니다.")
			}
			switch ev.Type {
			case "response.output_text.delta":
				text.WriteString(ev.Delta)
			case "response.completed":
				if text.Len() == 0 {
					for _, out := range ev.Response.Output {
						for _, block := range out.Content {
							if block.Type == "output_text" {
								text.WriteString(block.Text)
							}
						}
					}
				}
				return text.String(), nil
			case "error", "response.incomplete", "response.failed":
				return "", errors.New("모델 요청이 중단되었습니다. 모델 설정과 사용 가능 여부를 확인하세요.")
			}
		}
		return "", errors.New("모델 응답을 끝까지 받지 못했습니다.")
	}
	var data struct {
		Content    []textBlock
		Candidates []struct{ Content struct{ Parts []textBlock } }
	}
	if e := json.NewDecoder(body).Decode(&data); e != nil {
		return "", errors.New("모델 응답 형식이 올바르지 않습니다.")
	}
	var text strings.Builder
	if provider == "anthropic" {
		for _, block := range data.Content {
			if block.Type == "text" {
				text.WriteString(block.Text)
			}
		}
	} else if len(data.Candidates) > 0 {
		for _, part := range data.Candidates[0].Content.Parts {
			if !part.Thought {
				text.WriteString(part.Text)
			}
		}
	}
	return text.String(), nil
}
