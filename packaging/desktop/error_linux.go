package main

import "os/exec"

func showLaunchError(err error) {
	// File manager and Games menu launches have no visible terminal.
	exec.Command("zenity", "--error", "--title=Project Meridian", "--text="+err.Error()).Run()
}
