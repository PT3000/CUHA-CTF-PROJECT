<?php
// =============================================================
//  X-mas Album - 로그인
//  PHP 세션 기반. prepared statement + password_verify().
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

    // prepared statement 로 조회 -> SQLi 인증 우회 불가
    $stmt = db()->prepare('SELECT id, username, password_hash, album_token FROM users WHERE username = :u');
    $stmt->execute([':u' => $username]);
    $row = $stmt->fetch();

    // 해시 검증 (평문 비교 안 함)
    if ($row && password_verify($password, $row['password_hash'])) {
        login_session($row);
        header('Location: index.php');
        exit;
    }

    // 실패 시 아이디/비번 구분 없이 동일 메시지
    $error = '아이디 또는 비밀번호가 올바르지 않습니다.';
}
?>
<!DOCTYPE html>
<html lang="ko">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>🎄 X-mas Album - 로그인</title>
    <link rel="stylesheet" href="css/style.css">
</head>
<body>
    <div class="snow" aria-hidden="true"></div>
    <div class="container">
        <header class="hero">
            <h1>🎄 로그인</h1>
            <p class="subtitle">나만의 앨범으로 들어가기 🔑</p>
        </header>

        <section class="card auth-card">
            <?php if ($error !== ''): ?>
                <p class="form-error">❌ <?= h($error) ?></p>
            <?php endif; ?>

            <form class="auth-form" action="login.php" method="post">
                <label>아이디
                    <input type="text" name="username" value="<?= h($username) ?>"
                           autocomplete="username" required>
                </label>
                <label>비밀번호
                    <input type="password" name="password"
                           autocomplete="current-password" required>
                </label>
                <button type="submit" class="btn">로그인</button>
            </form>

            <p class="auth-switch">아직 계정이 없나요? <a href="register.php">회원가입</a></p>
        </section>
    </div>
</body>
</html>
