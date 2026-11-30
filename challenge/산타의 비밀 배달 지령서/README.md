# 산타의 비밀 배달 지령서

크리스마스이브, 북극 우체국 요정이 되어 산타가 남긴 영어 편지 네 통을 해독하는 고등학생용 암호학 CTF입니다. 플레이어는 브라우저 터미널에서 암호문을 읽고, 필요할 때 힌트를 열고, 해독한 편지의 한국어 번역을 읽을 수 있습니다.

**웹 게임은 편지를 열고, CTFd는 점수를 기록합니다.** 게임 터미널에서 `submit xmas{...}`를 입력하면 다음 봉투가 열립니다. CTFd의 해당 문제에는 같은 `xmas{...}`만 입력합니다. 게임 진행은 같은 브라우저의 쿠키에 저장됩니다.

## Docker로 실행하기

Docker Compose가 설치된 서버에서 대회 저장소를 클론한 다음, 산타 문제 폴더에서 실행하세요.

```sh
git clone https://github.com/PT3000/CUHA-CTF-PROJECT.git
cd "CUHA-CTF-PROJECT/challenge/산타의 비밀 배달 지령서"
docker compose up -d --build
```

같은 PC는 [localhost:8010](http://localhost:8010), 참가자 기기는 `http://서버주소:8010`으로 접속합니다. 첫 화면에서 `cat letter_01_chimney.txt`를 입력해 첫 편지를 확인하세요. 이 게임 폴더만 따로 받은 경우에도 그 폴더에서 같은 Compose 명령을 쓰면 됩니다.

게임 이미지에 첫 편지와 잠긴 봉투 네 개가 들어 있습니다. 각 정답으로 해당 한국어 번역과 다음 편지가 열립니다. 첫 실행 때 진행 쿠키 서명 키를 자동으로 만들며, Compose의 이름 있는 볼륨에 보관해 재시작 후에도 이어서 플레이할 수 있습니다.

## 대회 주소 연결하기

CTFd의 접속 정보에는 참가자가 열 수 있는 게임 주소를 입력하세요. 포트로 직접 연결하면 `http://서버주소:8010`입니다. HTTPS 도메인을 쓰면 리버스 프록시가 게임의 `/`와 `/api/` 요청을 모두 게임 서버의 8010번 포트로 전달하도록 설정하세요. 같은 호스트의 프록시만 연결할 때는 `.env`에 `SANTA_BIND_ADDRESS=127.0.0.1`을 지정할 수 있습니다.

`.env`에 실제 게임 주소를 아래 형식으로 설정한 뒤 Node 프로세스를 다시 시작하거나 `docker compose up -d`를 실행합니다. GitHub Pages 같은 정적 호스팅만으로는 편지 개방과 플래그 채점 API를 실행할 수 없습니다.

```dotenv
SANTA_PUBLIC_ORIGIN=https://letters.example.org
```

## CTFd에 문제 네 개 등록하기

기본 등록 파일에는 기존 게임 주소가 들어 있습니다. 직접 호스팅한 주소를 쓰려면 운영자 컴퓨터에만 운영자 ZIP을 풀고, 이 게임 폴더에서 아래 예시 주소를 **참가자가 접속할 게임 주소**로 바꿔 실행하세요. 네 문제의 등록 파일을 운영자 폴더에 갱신합니다.

```sh
python ctfd/prepare.py --game-url https://letters.example.org
```

이후 `ctfcli` 또는 CTFd 관리 화면에서 문제를 등록합니다. 네 문제 모두 같은 게임에 연결하고, 2·3·4번에는 각각 직전 편지를 선행 조건으로 지정합니다. 설치 순서와 점수 설정은 [CTFd 등록 안내](ctfd/README.md)를 따르세요.

참가자는 CTFd의 첫 문제에서 게임을 열고, 터미널과 CTFd에 각각 플래그를 제출합니다. 운영자는 일반 참가자 계정으로 1번 제출 전후에 2번의 잠금이 풀리는지와 점수판을 확인할 수 있습니다. [CTFd 문제 등록 문서](https://docs.ctfd.io/tutorials/challenges/creating-challenges/) · [CTFd 선행 문제 문서](https://docs.ctfd.io/docs/challenges/requirements/)
