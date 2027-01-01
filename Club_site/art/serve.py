"""Serves this folder on this computer only, and keeps the pictures that the page sends back in ../local/art."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'local' / 'art'


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args):
        super().__init__(*args, directory=str(HERE))

    def do_POST(self):
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / Path(self.path).name).write_bytes(self.rfile.read(int(self.headers['Content-Length'])))
        self.send_response(204)
        self.end_headers()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


ThreadingHTTPServer(('127.0.0.1', 8124), Handler).serve_forever()
