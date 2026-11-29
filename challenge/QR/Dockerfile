# Static site for the Xmas CTF QR puzzle — served by nginx.
FROM nginx:1.27-alpine

# Replace the default page with our files.
RUN rm -rf /usr/share/nginx/html/*
COPY index.html robots.txt xmas_flag.png /usr/share/nginx/html/

EXPOSE 80
