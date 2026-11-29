# 산타의 기록보관소-1

**점검 중**는 HTML 소스 분석 웹 CTF 문제입니다.

## Docker 실행

이 폴더에 `.env`를 만들고 `EXPECTED_FLAG`에 운영진이 정한 플래그를 입력합니다.

```dotenv
EXPECTED_FLAG=FLAG{...}
```

같은 폴더에서 실행합니다.

```sh
docker compose up -d --build --wait
```

브라우저에서 [http://127.0.0.1:8009/](http://127.0.0.1:8009/)를 엽니다. 종료할 때는 `docker compose stop`을 실행합니다.

## 정답 플래그

<details>
<summary>정답 보기</summary>

`FLAG{READ_THE_COMMENTS}`

</details>
