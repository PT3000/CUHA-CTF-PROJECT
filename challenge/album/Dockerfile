# X-mas Album - 의도적으로 취약한 파일 업로드 챌린지
# 베이스: 공식 PHP + Apache 이미지
FROM php:8.2-apache

# 웹 소스 복사
COPY src/ /var/www/html/

# ★ 취약점 핵심: 커스텀 아파치 설정 적용
#   - AddHandler 로 파일명 어디에든 .php 가 있으면 PHP 실행되게 함
#   - 소스/백업/.git 접근은 차단
COPY apache/xmas-album.conf /etc/apache2/conf-available/xmas-album.conf
RUN a2enconf xmas-album

# 플래그를 컨테이너 시작 시점에 환경변수로부터 생성하기 위한 엔트리포인트
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# 업로드 디렉토리: 웹서버가 쓸 수 있도록 권한 부여
RUN mkdir -p /var/www/html/uploads \
    && chown -R www-data:www-data /var/www/html/uploads \
    && chmod 775 /var/www/html/uploads

EXPOSE 80

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD ["apache2-foreground"]
