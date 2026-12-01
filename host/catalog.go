package main

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"time"
)

// ChatGPT model access varies by subscription. Select from the account's visible
// catalog after login. A transient catalog failure must not discard valid tokens.
func (s *service) accountModels(ctx context.Context, t oauthToken) []string {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	req, e := http.NewRequestWithContext(ctx, "GET", "https://chatgpt.com/backend-api/codex/models?client_version=0.171.0", nil)
	if e != nil {
		return nil
	}
	req.Header.Set("Authorization", "Bearer "+t.Access)
	if t.Account != "" {
		req.Header.Set("ChatGPT-Account-Id", t.Account)
	}
	resp, e := s.client.Do(req)
	if e != nil {
		return nil
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil
	}
	var listing struct {
		Models []struct{ Slug, Visibility string }
	}
	if e = json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&listing); e != nil {
		return nil
	}
	var result []string
	for _, m := range listing.Models {
		if m.Visibility == "list" && modelID.MatchString(m.Slug) {
			result = append(result, m.Slug)
		}
	}
	return result
}
