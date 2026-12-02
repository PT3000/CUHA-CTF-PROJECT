<?php
// =============================================================
//  X-mas Album - 회원가입
//  아이디 + 비밀번호로 가입. 가입 시 추측 불가능한 랜덤 앨범 토큰 발급.
// =============================================================

require __DIR__ . '/auth.php';

// 이미 로그인한 사용자는 메인으로
if (current_user() !== null) {
    header('Location: index.php');
    exit;
}

$error    = '';
$username = '';

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $username = trim((string)($_POST['username'] ?? ''));
    $password = (string)($_POST['password'] ?? '');
    $confirm  = (string)($_POST['confirm'] ?? '');

    if (!preg_match(USERNAME_RE, $username)) {
        $error = '아이디는 영문/숫자/밑줄 3~20자여야 합니다.';
    } elseif (strlen($password) < PASSWORD_MIN) {
        $error = '비밀번호는 최소 ' . PASSWORD_MIN . '자 이상이어야 합니다.';
    } elseif ($password !== $confirm) {
        $error = '비밀번호 확인이 일치하지 않습니다.';
    } else {
        // 추측 불가능한 랜덤 앨범 토큰 (48 hex = 24 bytes CSPRNG)
        $token = bin2hex(random_bytes(24));
        $hash  = password_hash($password, PASSWORD_DEFAULT);

        try {
            // prepared statement 로 삽입 -> SQLi 불가
            $stmt = db()->prepare(
                'INSERT INTO users (username, password_hash, album_token, created_at)
                 VALUES (:u, :p, :t, :c)'
            );
            $stmt->execute([
                ':u' => $username,
                ':p' => $hash,
                ':t' => $token,
                ':c' => time(),
            ]);

            // 앨범 폴더 생성 (www-data 가 쓸 수 있는 uploads 하위)
            $dir = user_album_dir($token);
            if (!is_dir($dir)) {
                @mkdir($dir, 0775, true);
            }

            // 가입 직후 자동 로그인
            login_session([
                'id'          => (int)db()->lastInsertId(),
                'username'    => $username,
                'album_token' => $token,
            ]);

            header('Location: index.php');
            exit;
        } catch (PDOException $e) {
            // UNIQUE 제약 위반 등 -> 아이디 중복으로 안내 (정보 노출 최소화)
            $error = '이미 사용 중인 아이디이거나 가입에 실패했습니다.';
        }
    }
}
?>
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>🎄 X-mas Album - 회원가입</title>
    <link rel="stylesheet" href="css/style.css">
</head>
<body>
    <div class="snow" aria-hidden="true"></div>
    <div class="container">
        <header class="hero">
            <h1>🎄 회원가입</h1>
            <p class="subtitle">나만의 크리스마스 앨범을 만들어 보세요 🎁</p>
        </header>

        <section class="card auth-card">
            <?php if ($error !== ''): ?>
                <p class="form-error">❌ <?= h($error) ?></p>
            <?php endif; ?>

            <form class="auth-form" action="register.php" method="post">
                <label>아이디
                    <input type="text" name="username" value="<?= h($username) ?>"
                           autocomplete="username" required
                           pattern="[A-Za-z0-9_]{3,20}"
                           title="영문/숫자/밑줄 3~20자">
                </label>
                <label>비밀번호
                    <input type="password" name="password"
                           autocomplete="new-password" required
                           minlength="<?= PASSWORD_MIN ?>">
                </label>
                <label>비밀번호 확인
                    <input type="password" name="confirm"
                           autocomplete="new-password" required
                           minlength="<?= PASSWORD_MIN ?>">
                </label>
                <button type="submit" class="btn">가입하고 시작하기</button>
            </form>

            <p class="auth-switch">이미 계정이 있나요? <a href="login.php">로그인</a></p>
        </section>
    </div>
</body>
</html>
