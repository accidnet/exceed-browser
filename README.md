# Exceed Browser

Windows에 설치해서 사용하는 Chromium 기반 AI 브라우저입니다. 브라우저에서 사이트에 직접 로그인하고, 사이드패널에 작업과 사용할 탭을 지정합니다. 어시스턴트는 페이지를 읽고 검색, 입력, 선택, 클릭, 스크롤을 수행하며 탭과 프레임 사이를 이동합니다.

**[Windows x64 설치 파일 다운로드](https://github.com/accidnet/exceed-browser/releases/latest)** · [엔진 출처 및 라이선스](THIRD_PARTY.md)

## 처음 사용하기

1. 릴리스의 `ExceedBrowser-…-windows-x64-setup.exe`를 실행합니다. **대상 위치 선택**에서 기본 경로를 사용하거나 **찾아보기**로 원하는 폴더를 고른 뒤 설치하세요. 재설치할 때는 이전 설치 경로가 표시됩니다. 설치가 끝나면 시작 메뉴에서 **Exceed Browser**를 엽니다. 설치 파일에는 Chromium이 포함되어 있습니다. 설치판은 코드 서명 전이라 Windows가 게시자를 확인하지 못할 수 있습니다. 릴리스의 `SHA256SUMS.txt`와 다운로드한 파일의 `Get-FileHash` 결과를 비교할 수 있습니다.
2. 새 탭의 **연결 설정**에서 **ChatGPT 로그인**을 누릅니다. 인증을 끝내고 모델을 확인한 뒤 **이 모델 사용**을 누릅니다. OpenAI, Anthropic, Gemini는 API 키로도 연결할 수 있습니다. 사용 가능한 모델은 계정에 따라 달라집니다.
3. 새 탭 검색은 DuckDuckGo로 시작하며 네이버·Google도 선택할 수 있습니다. 주소창 검색은 새 탭의 검색엔진 설정에서 사용할 공급자를 지정하세요.
4. Exceed에서 사용할 사이트에 로그인합니다. **AI 패널 열기**, 도구 모음의 Exceed 아이콘 또는 **Alt+Shift+E**로 패널을 열고 탭을 선택한 뒤 작업을 입력합니다.
5. 패널에서 작업 내역을 보고 중지하거나 설명을 추가해 이어갈 수 있습니다. 모델에는 선택한 화면의 텍스트와 조작 가능한 항목이 전송됩니다. 새 사이트나 프레임을 포함할 때는 패널이 확인을 요청합니다.

| 사용 예시 | 작업 요청 예시 |
| --- | --- |
| 쇼핑 탭에서 장바구니 채우기 | “무가당 두유 190mL 16개입을 찾아서 한 박스만 담고 상품명과 수량을 확인해 줘. 결제는 하지 마.” |
| 두 지도 탭 사이에 장소 복사 | “카카오맵의 내 카페 목록을 네이버지도에 저장해 줘. 주소로 대조하고 이미 있는 장소는 건너뛰어. 이름이 모호하면 물어봐.” |

## 동작 범위와 검증

브라우저 탭, 북마크, 방문 기록, 다운로드, 사이트별 로그인 세션은 Chromium이 관리합니다. Exceed 전용 프로필은 Windows의 `%LOCALAPPDATA%\Exceed Browser\User Data`에 저장됩니다. GPT OAuth는 OpenGem의 PKCE 로그인 흐름을 참고했으며, 토큰과 API 키는 Windows DPAPI로 암호화해 `%LOCALAPPDATA%\ExceedBrowser\AI`에 저장합니다. 앱을 제거해도 이 사용자 데이터는 유지됩니다.

하네스는 사이트 전용 셀렉터 없이 화면에 표시되는 DOM을 사용합니다. 비밀번호 입력란과 감지된 민감 필드는 관찰에서 제외하며, 로그인·인증 도전이나 결제로 판별한 동작은 사용자에게 넘깁니다. 화면 자체에 표시된 개인정보도 모델로 전송될 수 있습니다. 사이트가 버튼 동작을 숨기거나 지도·캔버스에만 결과를 그리면 확인이나 수동 조작이 필요할 수 있습니다.

Windows의 실제 Chromium에서 로그인 쿠키가 필요한 로컬 상점의 장바구니 담기, 다른 출처의 지도 프레임에서 장소 두 개를 읽어 다른 탭에 저장하기, 결제 버튼 및 잘못된 승인 거부를 확인했습니다. 이 테스트는 예측 가능한 모의 모델을 사용합니다. 실제 네이버지도·카카오맵의 공개 화면은 열렸고 쿠팡은 비로그인 헤드리스 테스트에서 HTTP 403을 반환했습니다. 실제 계정으로 쿠팡 장바구니, 지도 이전, ChatGPT 로그인 및 유료 모델 응답까지 검증하지는 않았습니다.

## 개발 및 배포

첫 Windows 설치판은 [ungoogled-chromium Windows](https://github.com/ungoogled-software/ungoogled-chromium-windows)의 검증된 x64 바이너리에 Exceed 제품명·창 제목, 전용 실행기, 실행 파일 아이콘, 새 탭, AI 사이드패널 및 네이티브 모델 호스트를 묶어 배포합니다. 사용자 PC에 Chrome이나 Node.js를 설치할 필요가 없습니다. Chromium 소스와 제품 패치를 관리하는 경로는 [chromium](chromium)에 있습니다. 이 릴리스는 전체 Chromium 소스를 새로 컴파일한 빌드와 구분됩니다.

Windows 개발 도구는 Node.js 22+, Go 1.23+, .NET Framework 4.x C# 컴파일러 및 Inno Setup 6입니다. PowerShell에서 다음을 실행합니다.

```powershell
Push-Location host
go test ./...
Pop-Location
node packaging/build-windows.mjs
```

`GO_EXE`와 `ISCC` 환경 변수로 컴파일러 실행 파일을 지정할 수 있습니다. 빌드가 엔진 버전과 SHA-256을 [잠금 파일](packaging/chromium.lock.json)과 대조하고 `dist`에 설치 파일과 체크섬을 생성합니다. 설치 후 `node tests/browser-harness.mjs "$env:LOCALAPPDATA\Programs\Exceed Browser\engine\chrome.exe"`로 브라우저 테스트를 실행합니다.

새 버전은 새 탭의 **버전 확인**에서 확인하고 설치 파일로 업데이트합니다. 유지보수 시 엔진 잠금 파일과 패치를 함께 갱신하고 위 검증을 반복해야 합니다. macOS에서는 사이드패널과 하네스를 공유하도록 구성했으며 모델 호스트에 Keychain 경로가 있습니다. macOS 앱 번들 및 서명·공증 설치판은 후속 작업입니다.
