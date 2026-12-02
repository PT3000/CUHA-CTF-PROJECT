<?php
// =============================================================
//  X-mas Album - 로그아웃
//  세션을 완전히 파기하고 로그인 페이지로 보낸다.
// =============================================================

require __DIR__ . '/auth.php';

$_SESSION = [];
if (ini_get('session.use_cookies')) {
    $p = session_get_cookie_params();
    setcookie(session_name(), '', time() - 42000,
        $p['path'], $p['domain'], $p['secure'], $p['httponly']);
}
session_destroy();

header('Location: login.php');
exit;
