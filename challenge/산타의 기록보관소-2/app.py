import os
from pathlib import Path

from flask import Flask, jsonify, request, send_file
from werkzeug.exceptions import HTTPException


app = Flask(__name__, static_folder=None)
page_path = Path(__file__).with_name("index.html")
challenge_path = f"/challenge/{int(os.environ['CHALLENGE_ID'])}"
expected_flag = os.environ["EXPECTED_FLAG"]
result_tag = '<p class="result" role="status" aria-atomic="true" data-status="{status}">{message}</p>'

messages = {
    "correct": "정답입니다.",
    "incorrect": "정답이 아닙니다.",
    "empty": "플래그를 입력하세요.",
}


@app.get("/")
@app.get("/index.html")
@app.get(challenge_path)
def index():
    return send_file(page_path, mimetype="text/html")


@app.post(challenge_path)
def submit():
    flag = request.form.get("flag", "").strip()
    if not flag:
        status = "empty"
    elif flag == expected_flag:
        status = "correct"
    else:
        status = "incorrect"

    message = messages[status]
    preferred_type = request.accept_mimetypes.best_match(["text/html", "application/json"])
    if preferred_type == "application/json":
        return jsonify(status=status, message=message)

    page = page_path.read_text(encoding="utf-8")
    return page.replace(
        result_tag.format(status="", message=""),
        result_tag.format(status=status, message=message),
        1,
    )


@app.errorhandler(HTTPException)
def http_error(error):
    response = error.get_response()
    response.set_data("요청을 처리할 수 없습니다.")
    response.content_type = "text/plain; charset=utf-8"
    return response
