package main

import (
	"bufio"
	"context"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// Long enough for the gateway, no real secret
var secret = strings.Repeat("x", 32)

func setup(t *testing.T, target http.HandlerFunc) (gateway, private *httptest.Server) {
	private = httptest.NewServer(target)
	targets, e := parse(secret, `[{"name":"Wiki","url":"`+private.URL+`/start"}]`)
	if e != nil {
		t.Fatal(e)
	}
	gateway = httptest.NewServer(handler(secret, targets, (&net.Dialer{}).DialContext))
	t.Cleanup(func() { gateway.Close(); private.Close() })
	return
}

func get(t *testing.T, url, key string) (int, string) {
	req, _ := http.NewRequestWithContext(context.Background(), "GET", url, nil)
	req.Header.Set("Authorization", "Bearer "+key)
	res, e := http.DefaultClient.Do(req)
	if e != nil {
		t.Fatal(e)
	}
	defer res.Body.Close()
	body, _ := io.ReadAll(res.Body)
	return res.StatusCode, string(body)
}

func TestRead(t *testing.T) {
	gateway, private := setup(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/start" || r.Header.Get("Authorization") != "" {
			t.Error("unexpected request", r.URL, r.Header)
		}
		io.WriteString(w, strings.Repeat("x", 2<<20))
	})
	if status, body := get(t, gateway.URL+"/read/Wiki", secret); status != 200 || len(body) != 1<<20 {
		t.Error("limited content expected", status, len(body))
	}
	for _, c := range [][2]string{{"/read/Wiki", "wrong"}, {"/read/Other", secret}, {"/read/" + private.URL, secret}} {
		if status, _ := get(t, gateway.URL+c[0], c[1]); status != 403 {
			t.Error("403 expected", c, status)
		}
	}
}

func TestRedirectStaysOutside(t *testing.T) {
	gateway, _ := setup(t, func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, "/secret", 302) })
	if status, _ := get(t, gateway.URL+"/read/Wiki", secret); status != 502 {
		t.Error("502 expected", status)
	}
}

func TestConnect(t *testing.T) {
	gateway, _ := setup(t, func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "private "+r.URL.Path) })
	open := func(target, key string) (net.Conn, *bufio.Reader, string) {
		conn, e := net.Dial("tcp", gateway.Listener.Addr().String())
		if e != nil {
			t.Fatal(e)
		}
		conn.SetDeadline(time.Now().Add(5 * time.Second))
		io.WriteString(conn, "CONNECT "+target+" HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer "+key+"\r\n\r\n")
		reader := bufio.NewReader(conn)
		line, _ := reader.ReadString('\n')
		return conn, reader, line
	}
	conn, reader, line := open("Wiki", secret)
	defer conn.Close()
	if !strings.Contains(line, "200") {
		t.Fatal(line)
	}
	reader.ReadString('\n')
	io.WriteString(conn, "GET /page HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
	if body, _ := io.ReadAll(reader); !strings.Contains(string(body), "private /page") {
		t.Error(string(body))
	}
	for _, c := range [][2]string{{"Wiki", "wrong"}, {"Other", secret}} {
		conn, _, line := open(c[0], c[1])
		conn.Close()
		if !strings.Contains(line, "403") {
			t.Error("403 expected", c, line)
		}
	}
}

func TestConfigurationAndHealth(t *testing.T) {
	for _, c := range [][2]string{{"short", "[]"}, {secret, "{"}, {secret, `[{"name":"a","url":"ftp://x"}]`}, {secret, `[{"name":"a","url":"https://u:p@x"}]`}} {
		if _, e := parse(c[0], c[1]); e == nil {
			t.Error("must be refused", c)
		}
	}
	gateway, _ := setup(t, func(http.ResponseWriter, *http.Request) {})
	address := gateway.Listener.Addr().String()
	if !healthy(address) {
		t.Error("healthy expected")
	}
	gateway.Close()
	if healthy(address) {
		t.Error("closed server is not healthy")
	}
}
