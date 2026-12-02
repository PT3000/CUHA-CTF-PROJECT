<?php
// =============================================================
//  X-mas Album - 공용 인증 / DB 헬퍼
//
//  ※ 보안 노트:
//     - 이 파일의 인증 로직은 "제대로" 구현되어야 한다.
//       (이 챌린지의 유일한 의도된 취약점은 파일 업로드 하나뿐)
//     - 모든 DB 접근은 prepared statement(바인딩) 사용 -> SQLi 불가
//     - 비밀번호는 password_hash() 저장 / password_verify() 검증
//     - 앨범 폴더는 추측 불가능한 랜덤 토큰(48 hex) 사용
// =============================================================

declare(strict_types=1);

// 계정 DB는 웹 루트(/var/www/html) 바깥에 두어 직접 다운로드를 막는다.
const DB_PATH     = '/var/www/data/users.db';
const UPLOAD_ROOT = __DIR__ . '/uploads';

// 입력 검증 규칙
const USERNAME_RE   = '/^[A-Za-z0-9_]{3,20}$/';
const PASSWORD_MIN  = 6;

session_start();

/** HTML 이스케이프 축약 */
function h(?string $s): string {
    return htmlspecialchars((string)$s, ENT_QUOTES, 'UTF-8');
}

/** PDO 싱글턴 + 최초 접근 시 테이블 생성 (에페메럴: 컨테이너 재생성 시 초기화) */
function db(): PDO {
    static $pdo = null;
    if ($pdo === null) {
        // DB 디렉토리 보장 (Dockerfile 에서 생성하지만 방어적으로 한 번 더)
        $dir = dirname(DB_PATH);
        if (!is_dir($dir)) {
            @mkdir($dir, 0775, true);
        }
        $pdo = new PDO('sqlite:' . DB_PATH);
        $pdo->setAttribute(PDO::ATTR_ERRMODE, PDO::ERRMODE_EXCEPTION);
        $pdo->setAttribute(PDO::ATTR_DEFAULT_FETCH_MODE, PDO::FETCH_ASSOC);
        $pdo->exec(
            'CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      TEXT    UNIQUE NOT NULL,
                password_hash TEXT    NOT NULL,
                album_token   TEXT    UNIQUE NOT NULL,
                created_at    INTEGER NOT NULL
            )'
        );
    }
    return $pdo;
}

/** 현재 로그인 사용자 정보 (없으면 null) */
function current_user(): ?array {
    if (empty($_SESSION['uid'])) {
        return null;
    }
    return [
        'id'          => (int)$_SESSION['uid'],
        'username'    => (string)($_SESSION['username'] ?? ''),
        'album_token' => (string)($_SESSION['album_token'] ?? ''),
    ];
}

/** 로그인 필수 페이지에서 호출: 미로그인 시 로그인 페이지로 리다이렉트 */
function require_login(): array {
    $u = current_user();
    if ($u === null) {
        header('Location: login.php');
        exit;
    }
    return $u;
}

/** 로그인 세션 설정 (세션 고정 방지를 위해 ID 재발급) */
function login_session(array $user): void {
    session_regenerate_id(true);
    $_SESSION['uid']         = (int)$user['id'];
    $_SESSION['username']    = (string)$user['username'];
    $_SESSION['album_token'] = (string)$user['album_token'];
}

/** 세션의 토큰에 해당하는 본인 앨범 폴더의 서버 경로 */
function user_album_dir(string $token): string {
    return UPLOAD_ROOT . '/' . $token;
}

/** 본인 앨범 폴더의 웹 경로 (끝에 / 없음) */
function user_album_web(string $token): string {
    return 'uploads/' . $token;
}

/** 상단 네비게이션 바 HTML */
function nav_html(array $user): string {
    $name = h($user['username']);
    return <<<HTML
<nav class="topnav">
  <a class="brand" href="index.php">🎄 X-mas Album</a>
  <div class="navlinks">
    <span class="whoami">👤 {$name}</span>
    <a href="gallery.php">갤러리</a>
    <a href="logout.php">로그아웃</a>
  </div>
</nav>
HTML;
}
