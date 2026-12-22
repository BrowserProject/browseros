package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"tailscale.com/tsnet"
	"time"
)

type service struct {
	Name string
	URL  string
}

type dialer func(ctx context.Context, network, address string) (net.Conn, error)

func parse(secret, services string) (map[string]*url.URL, error) {
	var entries []service
	if len(secret) < 32 || json.Unmarshal([]byte(services), &entries) != nil {
		return nil, errors.New("invalid gateway configuration")
	}
	targets := map[string]*url.URL{}
	for _, s := range entries {
		u, e := url.Parse(s.URL)
		if e != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") {
			return nil, errors.New("invalid service")
		}
		targets[s.Name] = u
	}
	return targets, nil
}

func healthy(address string) bool {
	client := http.Client{Timeout: 3 * time.Second}
	res, e := client.Get("http://" + address + "/health")
	if e != nil {
		return false
	}
	res.Body.Close()
	return res.StatusCode == 200
}

func main() {
	if len(os.Args) > 1 && os.Args[1] == "-health" {
		if !healthy("127.0.0.1:8787") {
			os.Exit(1)
		}
		return
	}
	secret := os.Getenv("GATEWAY_SECRET")
	targets, err := parse(secret, os.Getenv("SERVICES"))
	if err != nil {
		log.Fatal(err)
	}
	node := &tsnet.Server{Dir: "/state", Hostname: "browseros", AuthKey: os.Getenv("TS_AUTHKEY")}
	if err := node.Start(); err != nil {
		log.Fatal(err)
	}
	server := http.Server{Addr: ":8787", Handler: handler(secret, targets, node.Dial), ReadHeaderTimeout: 5 * time.Second}
	stop, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	go func() {
		<-stop.Done()
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		server.Shutdown(ctx)
	}()
	err = server.ListenAndServe()
	node.Close()
	if !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

func handler(secret string, targets map[string]*url.URL, dial dialer) http.HandlerFunc {
	client := &http.Client{Transport: &http.Transport{DialContext: dial, MaxIdleConns: 20, IdleConnTimeout: time.Minute}, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }, Timeout: 10 * time.Second}
	return func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "GET" && r.URL.Path == "/health" {
			return
		}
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
		remote, e := dial(ctx, "tcp", net.JoinHostPort(u.Hostname(), port))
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
}
