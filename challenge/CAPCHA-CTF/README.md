# CAPCHA-CTF

5단계 CAPTCHA CTF를 Docker로 시험 운영하는 패키지입니다. Docker와 Docker Compose가 필요합니다.

저장소 루트에서 다음을 실행하세요.

```sh
cd challenge/CAPCHA-CTF
docker compose up --build -d
docker compose ps
```

브라우저에서 [http://127.0.0.1:8770/](http://127.0.0.1:8770/)을 여세요. 최초 실행 시 Python 베이스 이미지 다운로드에 인터넷 연결이 필요할 수 있습니다. 실행을 마치면 같은 폴더에서 `docker compose down`을 실행하세요.

기본 실행은 데모 플래그를 사용합니다. 설정을 바꾸려면 `.env.example`을 `.env`로 복사한 후 편집하세요. 웹 포트가 이미 사용 중이면 `HOST_PORT`를 바꾸고 해당 포트로 접속하세요.

서버에는 문제 판정에 필요한 데이터가 포함돼 있습니다. 실제 대회용 플래그는 `.env`의 `CTF_FLAG`로 지정하고 `DEMO_MODE=false`로 설정하세요.
