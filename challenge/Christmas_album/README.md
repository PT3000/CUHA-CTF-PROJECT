# 🎄 X-mas Album — 출제자용 README

고등학생 대상 CTF용 **의도적으로 취약한** 파일 업로드 웹 챌린지입니다.
통제된 CTF 환경에 배포하는 **교육용 취약 타겟**입니다.

- **카테고리**: Web
- **난이도**: Easy
- **취약점**: 파일 업로드 (느슨한 화이트리스트 + 더블 익스텐션 → `AddHandler` 로 PHP 실행)

> ⚠️ 이 애플리케이션은 **일부러 취약하게** 만들어졌습니다. 반드시 격리된 CTF 환경에서만 실행하세요.

---

## 🚀 빌드 & 실행

사전 요구사항: Docker + Docker Compose

```bash
cd album
docker compose up -d --build
```

- 접속: <http://localhost:8003>
- 포트 변경: `docker-compose.yml` 의 `ports` (`"8003:80"`) 에서 호스트 포트를 바꾸세요.

종료 / 정리:

```bash
docker compose down
```

---

## 🧩 동작 개요

| 경로 | 설명 |
|------|------|
| `/index.php`   | 메인 + 업로드 폼 (jpg/png 안내) |
| `/upload.php`  | 업로드 처리 (★느슨한 확장자 검증) |
| `/gallery.php` | 업로드된 사진 썸네일 + 실제 경로 노출 |
| `/uploads/`    | 업로드 저장소 (웹 접근 + PHP 실행 가능) |
| `/flag.txt`    | 플래그 (웹 루트 바깥, RCE 로만 획득) |

---
