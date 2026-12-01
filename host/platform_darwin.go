package main

/*
#cgo LDFLAGS: -framework Security -framework CoreFoundation
#include <Security/Security.h>
#include <string.h>
static OSStatus findKey(unsigned char* dest){
 const char *service="com.exceed.browser.vault", *account="storage";
 UInt32 length=0; void *bytes=NULL;
 OSStatus s=SecKeychainFindGenericPassword(NULL,strlen(service),service,strlen(account),account,&length,&bytes,NULL);
 if(s==errSecSuccess){
   if(length==32){memcpy(dest,bytes,32);}else{s=errSecDecode;}
   SecKeychainItemFreeContent(NULL,bytes);
 }
 return s;
}
static OSStatus addKey(const unsigned char* bytes){
 const char *service="com.exceed.browser.vault", *account="storage";
 return SecKeychainAddGenericPassword(NULL,strlen(service),service,strlen(account),account,32,bytes,NULL);
}
*/
import "C"
import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"errors"
	"os"
	"os/exec"
	"syscall"
	"unsafe"
)

func keyCipher(create bool) (cipher.AEAD, error) {
	k := make([]byte, 32)
	p := (*C.uchar)(unsafe.Pointer(&k[0]))
	s := C.findKey(p)
	if create && s == C.errSecItemNotFound {
		if _, e := rand.Read(k); e != nil {
			return nil, e
		}
		s = C.addKey(p)
		if s == C.errSecDuplicateItem {
			s = C.findKey(p)
		}
	}
	if s != C.errSecSuccess {
		return nil, errors.New("키체인을 열 수 없습니다.")
	}
	b, e := aes.NewCipher(k)
	if e != nil {
		return nil, e
	}
	return cipher.NewGCM(b)
}
func seal(b []byte) ([]byte, error) {
	a, e := keyCipher(true)
	if e != nil {
		return nil, e
	}
	n := make([]byte, a.NonceSize())
	if _, e = rand.Read(n); e != nil {
		return nil, e
	}
	return a.Seal(n, n, b, nil), nil
}
func unseal(b []byte) ([]byte, error) {
	a, e := keyCipher(false)
	if e != nil {
		return nil, e
	}
	if len(b) < a.NonceSize() {
		return nil, errors.New("저장된 데이터가 올바르지 않습니다.")
	}
	return a.Open(nil, b[:a.NonceSize()], b[a.NonceSize():], nil)
}
func tryLock(f *os.File) (bool, error) {
	e := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
	if e == syscall.EWOULDBLOCK {
		return false, nil
	}
	return e == nil, e
}
func openAuthorization(raw string) error { return exec.Command("/usr/bin/open", raw).Run() }
