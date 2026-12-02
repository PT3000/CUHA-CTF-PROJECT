# 틀린그림찾기

- **분류** 포렌식
- **점수** 150점
- **기본 포트** 8017

크리스마스 우체국 사진이 찢어졌습니다. 손상된 원본 PNG를 받아 두 그림에서 다른 곳 다섯 군데를 찾아보세요.

## 서버 실행

운영진용 판정 JSON을 저장소 바깥에 둡니다. JSON의 플래그 값은 CTFd에 등록한 값과 같아야 합니다. 컨테이너의 UID 10001이 이 파일을 읽을 수 있어야 합니다.

이 문제 폴더에서 판정 JSON의 서버 경로를 지정하고 실행합니다.

```sh
export SPOT_JUDGE_FILE=/srv/ctf-secrets/spot-difference.json
docker compose up -d --build
```

접속 주소는 `http://<서버 주소>:8017/`입니다. 외부 포트를 바꾸려면 `SPOT_PORT`를 설정합니다. 진행 기록은 Compose의 `spot-progress` 볼륨에 저장됩니다.
