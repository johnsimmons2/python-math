"""Start the numlab API server: ``python -m numlab [--port 8765]``."""

import argparse
import multiprocessing


def main():
    ap = argparse.ArgumentParser(prog="numlab")
    ap.add_argument("--host", default="127.0.0.1")
    ap.add_argument("--port", type=int, default=8765)
    args = ap.parse_args()

    import uvicorn

    from numlab.api.app import create_app

    uvicorn.run(create_app(), host=args.host, port=args.port, log_level="info")


if __name__ == "__main__":
    multiprocessing.freeze_support()
    main()
