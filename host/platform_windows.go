package main

import (
	"errors"
	"os"
	"syscall"
	"unsafe"
)

var crypt32 = syscall.NewLazyDLL("crypt32.dll")
var protect = crypt32.NewProc("CryptProtectData")
var unprotect = crypt32.NewProc("CryptUnprotectData")
var kernel = syscall.NewLazyDLL("kernel32.dll")
var freeLocal = kernel.NewProc("LocalFree")
var lockFile = kernel.NewProc("LockFileEx")
var shellExecute = syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")

type blob struct {
	Size uint32
	Data *byte
}

func dpapi(proc *syscall.LazyProc, input []byte) ([]byte, error) {
	if len(input) == 0 {
		return nil, errors.New("empty secret")
	}
	in := blob{uint32(len(input)), &input[0]}
	var out blob
	// CRYPTPROTECT_UI_FORBIDDEN; default DPAPI scope is this Windows user.
	ok, _, e := proc.Call(uintptr(unsafe.Pointer(&in)), 0, 0, 0, 0, 1, uintptr(unsafe.Pointer(&out)))
	if ok == 0 {
		return nil, e
	}
	defer freeLocal.Call(uintptr(unsafe.Pointer(out.Data)))
	return append([]byte(nil), unsafe.Slice(out.Data, int(out.Size))...), nil
}
func seal(b []byte) ([]byte, error)   { return dpapi(protect, b) }
func unseal(b []byte) ([]byte, error) { return dpapi(unprotect, b) }
func tryLock(f *os.File) (bool, error) {
	var overlapped syscall.Overlapped
	ok, _, e := lockFile.Call(f.Fd(), 3, 0, 1, 0, uintptr(unsafe.Pointer(&overlapped)))
	if ok != 0 {
		return true, nil
	}
	if e == syscall.Errno(33) {
		return false, nil
	}
	return false, e
}
func openAuthorization(raw string) error {
	uri, e := syscall.UTF16PtrFromString(raw)
	if e != nil {
		return e
	}
	op, _ := syscall.UTF16PtrFromString("open")
	r, _, _ := shellExecute.Call(0, uintptr(unsafe.Pointer(op)), uintptr(unsafe.Pointer(uri)), 0, 0, 1)
	if r <= 32 {
		return errors.New("기본 브라우저에서 로그인 화면을 열지 못했습니다.")
	}
	return nil
}
