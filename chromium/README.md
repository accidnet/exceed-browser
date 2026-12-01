# Chromium 소스에서 Exceed Browser 실행하기

Windows v0.1.0 설치판은 해시를 고정한 ungoogled-chromium Windows 바이너리, 수정된 제품명 리소스, Exceed 실행기, 어시스턴트, 네이티브 모델 호스트를 함께 배포합니다. 아래 절차는 별도의 Chromium **소스 빌드**를 위한 개발 경로입니다. 이 경로의 C++ 패치와 GN 패키징은 Windows 설치판의 엔진 바이너리를 빌드하는 데 사용되지 않았습니다.

두 경로 모두 저장소의 `extension/` 코드를 사용합니다. 소스 빌드에서는 프로필 초기화 시 C++에서 리소스 경로에 있는 어시스턴트를 일반 확장 권한으로 로드합니다. 기존 확장과 사용자 개발용 확장 로드 절차도 유지됩니다. 일반 프로필에서 확장을 허용한 경우에 동작하며, Chromium의 향상된 보호 및 명령줄 확장 차단 정책을 따릅니다. macOS에서는 GN이 프레임워크를 조립할 때 어시스턴트 리소스를 포함합니다.

## Windows

64비트 Windows 개발 환경에 Node.js, Git, depot_tools 및 해당 태그의 Chromium이 요구하는 Visual Studio와 Windows SDK가 필요합니다. 새 Chromium 전용 체크아웃 폴더를 사용하세요. [Chromium의 Windows 빌드 지침](https://chromium.googlesource.com/chromium/src/+/refs/tags/158.0.8127.88/docs/windows_build_instructions.md)

Exceed 저장소의 Developer PowerShell에서 실행합니다.

```powershell
.\chromium\build-source.ps1 -Checkout C:\src\exceed-chromium
& 'C:\src\exceed-chromium\src\out\Exceed\chrome.exe' "--user-data-dir=$env:LOCALAPPDATA\Exceed Browser\Source Dev"
```

스크립트는 배포 잠금 파일에서 Chromium 태그를 읽고, 의존성을 동기화한 다음 제품 이름 및 어시스턴트 패치를 적용합니다. `chrome.exe` 옆의 `resources/exceed_assistant/manifest.json`이 생성되고 Alt+Shift+E로 어시스턴트를 열 수 있습니다. 모델을 사용하려면 Windows 설치판을 설치해 네이티브 호스트를 등록하세요. 설치판의 `com.exceed.browser` 등록을 소스 빌드에서도 사용합니다.

## macOS 개발 빌드

Xcode와 SDK, Git, depot_tools, Node.js, Go를 준비합니다. 아래는 새 전용 체크아웃에서 네이티브 CPU 아키텍처용 앱과 개발용 호스트를 빌드하는 명령입니다. 명령은 Exceed 저장소 루트에서 시작합니다. [Chromium의 macOS 빌드 지침](https://chromium.googlesource.com/chromium/src/+/refs/tags/158.0.8127.88/docs/mac_build_instructions.md)

```sh
set -eu
project="$(pwd -P)"
checkout="$HOME/src/exceed-chromium"
profile="$HOME/Library/Application Support/Exceed Browser Source Dev"
tag="$(node -p "require('./packaging/chromium.lock.json').release.split('-')[0]")"
mkdir -p "$checkout"
cd "$checkout"
gclient config https://chromium.googlesource.com/chromium/src.git
gclient sync --no-history --revision "src@refs/tags/$tag"
cd src
git apply --check "$project/chromium/patches/product-branding.patch" "$project/chromium/patches/bundled-assistant.patch"
git apply "$project/chromium/patches/product-branding.patch" "$project/chromium/patches/bundled-assistant.patch"
node "$project/chromium/stage-assistant.mjs" "$PWD"
gn gen out/Exceed --args='is_debug=false is_component_build=false symbol_level=0'
autoninja -C out/Exceed chrome

host_dir="$profile/NativeMessagingHosts"
mkdir -p "$host_dir"
(cd "$project/host" && CGO_ENABLED=1 go build -o "$host_dir/ExceedHost" .)
node - "$project/packaging/windows/com.exceed.browser.json" "$host_dir" <<'JS'
const fs = require('node:fs'), path = require('node:path');
const [template, directory] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(template, 'utf8'));
manifest.path = path.join(directory, 'ExceedHost');
fs.writeFileSync(path.join(directory, manifest.name + '.json'), JSON.stringify(manifest, null, 2));
JS
open -n "out/Exceed/Exceed Browser.app" --args "--user-data-dir=$profile"
```

빌드한 앱의 `Contents/Frameworks/Exceed Browser Framework.framework/Resources/exceed_assistant/`에 확장이 들어갑니다. 전용 개발 프로필의 `NativeMessagingHosts`에서 절대 경로로 모델 호스트를 찾고, 호스트는 macOS 키체인을 사용합니다. 이 절차는 macOS용 서명·공증 또는 DMG 배포 절차를 포함하지 않습니다.

## 변경 후 확인

확장 파일을 고친 뒤에는 Exceed 저장소에서 `node chromium/stage-assistant.mjs <체크아웃의 src>`를 다시 실행하고, Chromium의 `src`에서 `autoninja -C out/Exceed chrome`을 실행하세요. 어시스턴트가 `chrome://extensions`에 표시되고, 일반 웹 탭을 열어 작업 탭으로 선택할 수 있는지 확인합니다. 별도 확장을 추가한 뒤 브라우저를 재시작하면 기존 확장과 Exceed 어시스턴트가 함께 표시되어야 합니다.

고정한 158.0.8127.88 태그에서 원본 파일을 취득해 두 패치에 대해 `git apply --check`와 실제 적용을 확인했고, 스테이징을 두 번 실행한 뒤 확장 입력 파일 17개의 바이트가 저장소 원본과 일치하는지 검증했습니다. 전체 소스 컴파일과 macOS 기기 실행은 아직 검증하지 않았습니다. 원본 구현은 [프로필 확장 시작점](https://github.com/chromium/chromium/blob/158.0.8127.88/chrome/browser/extensions/extension_service.cc), [일반 확장 로더](https://github.com/chromium/chromium/blob/158.0.8127.88/extensions/browser/unpacked_installer.cc), [운영체제별 리소스 경로](https://github.com/chromium/chromium/blob/158.0.8127.88/chrome/common/chrome_paths.cc), [Windows 실행 파일 및 Mac 프레임워크 빌드 정의](https://github.com/chromium/chromium/blob/158.0.8127.88/chrome/BUILD.gn)에서 확인할 수 있습니다.
