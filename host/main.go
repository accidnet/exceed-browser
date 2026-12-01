package main

import (
	"bufio"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"os"
	"sync"
	"time"
)

const origin = "chrome-extension://lemfahlpkhpohfjkpbchhaaghjgbjbjm/"
const maxFrame = 900 * 1024

type request struct {
	ID       string `json:"id"`
	Type     string `json:"type"`
	Provider string `json:"provider"`
	Model    string `json:"model"`
	APIKey   string `json:"apiKey"`
	System   string `json:"system"`
	Input    string `json:"input"`
	TargetID string `json:"targetId"`
}

type reply struct {
	ID     string `json:"id"`
	OK     bool   `json:"ok"`
	Result any    `json:"result,omitempty"`
	Error  string `json:"error,omitempty"`
}

type service struct {
	store    *vault
	client   *http.Client
	tokenURL string
}

func newService(v *vault) *service {
	// A redirect must never forward a provider credential or private page content.
	return &service{v, &http.Client{Timeout: 120 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}, "https://auth.openai.com/oauth/token"}
}

func (s *service) handle(ctx context.Context, r request) (any, error) {
	switch r.Type {
	case "status", "configure", "logout":
		return s.settings(ctx, r)
	case "login":
		return s.login(ctx, r)
	case "generate":
		return s.generate(ctx, r)
	default:
		return nil, errors.New("알 수 없는 요청입니다.")
	}
}

func serve(s *service, input io.Reader, output io.Writer) {
	ctx, stop := context.WithCancel(context.Background())
	var wg sync.WaitGroup
	defer func() { stop(); wg.Wait() }()
	var mu, writes sync.Mutex
	pending := map[string]context.CancelFunc{}
	send := func(out reply) {
		data, err := json.Marshal(out)
		if err != nil || len(data) > maxFrame {
			return
		}
		writes.Lock()
		defer writes.Unlock()
		// Keep length and body contiguous on pipes shared by concurrent requests.
		packet := make([]byte, 4, len(data)+4)
		binary.LittleEndian.PutUint32(packet, uint32(len(data)))
		_, _ = output.Write(append(packet, data...))
	}
	reader := bufio.NewReader(input)
	for {
		var n uint32
		if err := binary.Read(reader, binary.LittleEndian, &n); err != nil || n == 0 || n > maxFrame {
			return
		}
		data := make([]byte, n)
		if _, err := io.ReadFull(reader, data); err != nil {
			return
		}
		var r request
		if err := json.Unmarshal(data, &r); err != nil || len(r.ID) > 128 || r.ID == "" {
			send(reply{ID: r.ID, Error: "요청 형식 오류"})
			continue
		}
		mu.Lock()
		if r.Type == "cancel" {
			if cancel := pending[r.TargetID]; cancel != nil {
				cancel()
			}
			mu.Unlock()
			send(reply{ID: r.ID, OK: true, Result: struct{}{}})
			continue
		}
		if _, ok := pending[r.ID]; ok || len(pending) >= 8 {
			mu.Unlock()
			send(reply{ID: r.ID, Error: "진행 중인 요청을 마친 후 다시 시도하세요."})
			continue
		}
		ttl := 150 * time.Second
		if r.Type == "login" {
			ttl = 5 * time.Minute
		}
		task, cancel := context.WithTimeout(ctx, ttl)
		pending[r.ID] = cancel
		mu.Unlock()
		wg.Add(1)
		go func(r request) {
			defer wg.Done()
			result, err := s.handle(task, r)
			out := reply{ID: r.ID, OK: err == nil, Result: result}
			if err != nil {
				out.Result = nil
				out.Error = err.Error()
			}
			mu.Lock()
			delete(pending, r.ID)
			mu.Unlock()
			cancel()
			send(out)
		}(r)
	}
}

func main() {
	if len(os.Args) < 2 || os.Args[1] != origin {
		os.Exit(2)
	}
	v, err := newVault()
	if err != nil {
		os.Exit(1)
	}
	serve(newService(v), os.Stdin, os.Stdout)
}
