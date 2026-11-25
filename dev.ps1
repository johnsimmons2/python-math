# Starts the numlab backend (FastAPI on :8765) and frontend (Vite on :5173).
# First-time setup:
#   py -3.13 -m venv backend\.venv
#   backend\.venv\Scripts\python -m pip install -e "backend[dev,gpu]"
#   cd frontend; npm install
$root = $PSScriptRoot
$backend = Start-Process -PassThru -NoNewWindow -FilePath "$root\backend\.venv\Scripts\python.exe" -ArgumentList "-m", "numlab" -WorkingDirectory "$root\backend"
try {
    Push-Location "$root\frontend"
    npm run dev
} finally {
    Pop-Location
    Stop-Process -Id $backend.Id -ErrorAction SilentlyContinue
}
