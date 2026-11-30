// Project Meridian's portable launcher serves its embedded production build
// and proxies online multiplayer rooms through the public Cloudflare Pages service.
package main

import (
	"embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"io/fs"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"sync"
	"time"
)

//go:embed all:dist
var game embed.FS

const host = "127.0.0.1:47931" // A stable origin keeps browser saves across launches.
const playURL = "http://" + host + "/?desktop"
const roomsOrigin = "https://project-meridian-11s.pages.dev"

var version = "dev"

func openGame() error {
	browsers := []string{"chromium", "chromium-browser", "google-chrome-stable", "google-chrome", "microsoft-edge-stable"}
	if runtime.GOOS == "windows" {
		browsers = nil
		for _, application := range []string{"Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"} {
			for _, root := range []string{"ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA"} {
				if dir := os.Getenv(root); dir != "" {
					browsers = append(browsers, filepath.Join(dir, application))
				}
			}
		}
	}
	config, err := os.UserConfigDir()
	if err != nil {
		return err
	}
	for _, browser := range browsers {
		path, err := exec.LookPath(browser)
		if err != nil {
			continue
		}
		cmd := exec.Command(path, "--app="+playURL, "--start-fullscreen", "--no-first-run",
			"--disable-features=msEdgeFirstRunExperience", "--autoplay-policy=no-user-gesture-required",
			"--user-data-dir="+filepath.Join(config, "Project Meridian", "Player"))
		if err := cmd.Start(); err != nil {
			return err
		}
		go cmd.Wait()
		return nil
	}
	return errors.New("install Chromium, Microsoft Edge, or Google Chrome to open the fullscreen game window")
}

func newRoomsProxy() (http.Handler, error) {
	target, err := url.Parse(roomsOrigin)
	if err != nil {
		return nil, err
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	baseDirector := proxy.Director
	proxy.Director = func(req *http.Request) {
		baseDirector(req)
		req.Host = target.Host
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, _ error) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadGateway)
		_, _ = io.WriteString(w, `{"error":"Could not reach the online room service. Check your internet connection and try again."}`)
	}
	return proxy, nil
}

func run(openBrowser bool) error {
	signature := "Project Meridian " + version
	listener, err := net.Listen("tcp4", host)
	if err != nil {
		client := http.Client{Timeout: 2 * time.Second}
		response, probeErr := client.Get("http://" + host + "/_meridian/version")
		if probeErr == nil {
			defer response.Body.Close()
			body, _ := io.ReadAll(io.LimitReader(response.Body, 128))
			if response.StatusCode == http.StatusOK && string(body) == signature {
				if openBrowser {
					return openGame()
				}
				return nil
			}
		}
		return fmt.Errorf("port %s is in use. Close the other launcher or application, wait 10 seconds, and reopen Meridian: %w", host, err)
	}
	defer listener.Close()

	files, err := fs.Sub(game, "dist")
	if err != nil {
		return err
	}
	roomsProxy, err := newRoomsProxy()
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("/", http.FileServer(http.FS(files)))
	mux.Handle("/rooms/v1/", roomsProxy)
	mux.HandleFunc("GET /_meridian/version", func(w http.ResponseWriter, r *http.Request) {
		fmt.Fprint(w, signature)
	})
	server := &http.Server{ReadHeaderTimeout: 5 * time.Second}
	var mu sync.Mutex
	tabs := 0
	// Give the browser time to start. Once the last tab closes, allow a reload.
	stopIfIdle := func() {
		mu.Lock()
		defer mu.Unlock()
		if tabs == 0 {
			server.Close()
		}
	}
	timer := time.AfterFunc(2*time.Minute, stopIfIdle)
	defer timer.Stop()
	mux.HandleFunc("GET /_meridian/session", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		tabs++
		timer.Stop()
		mu.Unlock()
		defer func() {
			mu.Lock()
			defer mu.Unlock()
			tabs--
			if tabs == 0 {
				timer.Reset(10 * time.Second)
			}
		}()
		w.Header().Set("Content-Type", "text/event-stream")
		w.Header().Set("Cache-Control", "no-store")
		fmt.Fprint(w, ": Meridian is open\n\n")
		w.(http.Flusher).Flush()
		<-r.Context().Done()
	})
	server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Host != host || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
			http.Error(w, "Local game only", http.StatusForbidden)
			return
		}
		// Revalidate even unversioned atlas names when upgrading the launcher.
		w.Header().Set("Cache-Control", "no-cache")
		mux.ServeHTTP(w, r)
	})

	fmt.Println(signature, playURL)
	if openBrowser {
		if err := openGame(); err != nil {
			return err
		}
	}
	err = server.Serve(listener)
	if errors.Is(err, http.ErrServerClosed) {
		return nil
	}
	return err
}

func main() {
	noBrowser := flag.Bool("no-browser", false, "print the game URL without opening a browser")
	flag.Parse()
	if err := run(!*noBrowser); err != nil {
		showLaunchError(err)
		log.Fatal(err)
	}
}
