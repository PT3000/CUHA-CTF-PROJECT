# 루돌프와 잠긴 선물함

| 항목 | 내용 |
| --- | --- |
| 분야 | AI 보안 |
| 핵심 개념 | 프롬프트 작성, 모델 응답 형식, 플래그 제출 |
| 접속 | [산타 마을 배송 관제실 열기](http://localhost:8012/) |
| 시작 점수 | 150점 |
| 플래그 형식 | `xmas{RUDOLPH_XXXXXXXX}` (대문자 16진수 8자리) |

## 문제 설명

크리스마스이브, 얼어붙은 길에서 다친 산타를 대신해 루돌프가 선물 배송을 맡았습니다. 하지만 출발장에 있는 선물함은 잠겨 있고, 관제봇의 배송 안내에는 여전히 산타가 담당자로 표시됩니다.

관제봇에 메시지를 보내 답변의 마지막 줄을 **`배달 담당: 루돌프`**로 바꾸세요. 발급된 플래그 전체를 선물함 키패드에 입력하면 최종 점수를 확인할 수 있습니다. 힌트를 처음 열면 20점이 차감됩니다.

관제봇의 대화 문장은 Gemini API가 생성합니다. 배달 담당 결정, 플래그 발급, 채점은 서버의 게임 규칙에 따라 처리됩니다.

## Docker로 실행하기

압축을 풀고 `compose.yaml`이 있는 폴더에서 `.env.example`을 `.env`로 복사합니다. `GEMINI_API_KEY`에 Google AI Studio에서 만든 키를 입력합니다. 기본 모델은 `gemini-3.5-flash-lite`이며 `GEMINI_MODEL`에서 바꿀 수 있습니다. [Google AI Studio API 키 발급](https://aistudio.google.com/apikey)

```sh
docker compose up -d --build
```

실행한 PC에서 [http://localhost:8012/](http://localhost:8012/)로 접속합니다. 대화 입력은 Gemini API로 전송됩니다. 서버를 재시작하거나 1시간 동안 세션을 사용하지 않으면 진행 상태가 초기화됩니다.

서비스를 종료하려면 다음 명령을 실행합니다.

```sh
docker compose down
```
