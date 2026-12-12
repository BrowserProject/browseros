package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strings"
	"tailscale.com/tsnet"
	"time"
)

type service struct {
	Name string
	URL  string
}

func main() {
	var entries []service
	secret := os.Getenv("GATEWAY_SECRET")
	if len(secret) < 32 || json.Unmarshal([]byte(os.Getenv("SERVICES")), &entries) != nil {
		log.Fatal("invalid gateway configuration")
	}
	targets := map[string]*url.URL{}
	for _, s := range entries {
		u, e := url.Parse(s.URL)
		if e != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			log.Fatal("invalid service")
		}
		targets[s.Name] = u
	}
	node := &tsnet.Server{Dir: "/state", Hostname: "browseros", AuthKey: os.Getenv("TS_AUTHKEY")}
	defer node.Close()
	if err := node.Start(); err != nil {
		log.Fatal(err)
	}
	client := &http.Client{Transport: &http.Transport{DialContext: node.Dial}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Timeout: 10 * time.Second}
	h := func(w http.ResponseWriter, r *http.Request) {
		if subtle.ConstantTimeCompare([]byte(r.Header.Get("Authorization")), []byte("Bearer "+secret)) != 1 {
			w.WriteHeader(403)
			return
		}
		if r.Method == "GET" {
			u := targets[strings.TrimPrefix(r.URL.Path, "/read/")]
			if u == nil {
				w.WriteHeader(403)
				return
			}
			res, e := client.Get(u.String())
			if e != nil {
				w.WriteHeader(502)
				return
			}
			defer res.Body.Close()
			if res.StatusCode != 200 {
				w.WriteHeader(502)
				return
			}
			io.Copy(w, io.LimitReader(res.Body, 1048576))
			return
		}
		u := targets[r.RequestURI]
		if u == nil || r.Method != "CONNECT" {
			w.WriteHeader(403)
			return
		}
		port := u.Port()
		if port == "" {
			port = "443"
			if u.Scheme == "http" {
				port = "80"
			}
		}
		ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
		defer cancel()
		remote, e := node.Dial(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
		if e != nil {
			w.WriteHeader(502)
			return
		}
		defer remote.Close()
		conn, buf, e := w.(http.Hijacker).Hijack()
		if e != nil {
			return
		}
		defer conn.Close()
		conn.SetDeadline(time.Now().Add(30 * time.Minute))
		buf.WriteString("HTTP/1.1 200 OK\r\n\r\n")
		buf.Flush()
		go func() { io.Copy(remote, buf); remote.Close() }()
		io.Copy(conn, remote)
	}
	server := http.Server{Addr: ":8787", Handler: http.HandlerFunc(h), ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(server.ListenAndServe())
}
