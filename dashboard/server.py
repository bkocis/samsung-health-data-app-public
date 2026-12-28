#!/usr/bin/env python3
"""Serve the personal dashboard on localhost only."""
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import os

ROOT = os.path.dirname(os.path.abspath(__file__))

class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=ROOT, **kwargs)

if __name__ == "__main__":
    address = "127.0.0.1"
    port = 8765
    print(f"Dashboard: http://{address}:{port}  (Ctrl+C to stop)")
    ThreadingHTTPServer((address, port), Handler).serve_forever()
