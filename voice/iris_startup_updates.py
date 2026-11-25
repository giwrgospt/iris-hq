"""Read-only discovery; no downloads of weights, installers or firmware."""
import json
import re
import subprocess
import urllib.request
from iris_meta import REVISION, REPO


def metadata(endpoint):
    with urllib.request.urlopen('https://huggingface.co/api/models' + endpoint, timeout=5) as response:
        payload = response.read(131073)
    if len(payload) > 131072:
        raise ValueError('oversize metadata')
    return json.loads(payload)


def check():
    repo = REPO
    try:
        sha = metadata('/' + repo)['sha']
        if not re.fullmatch('[0-9a-f]{40}', sha): raise ValueError('revision')
        model = 'ίδια έκδοση' if sha == REVISION else 'διαφορετική έκδοση για δοκιμή'
    except Exception:
        model = 'άγνωστη έκδοση'
    try:
        rows = metadata('?pipeline_tag=automatic-speech-recognition&filter=el&sort=lastModified&direction=-1&limit=5')
        ids = [x['id'] for x in rows if isinstance(x, dict) and isinstance(x.get('id'), str) and x['id'] != repo and re.fullmatch(r'[\w.-]+/[\w.-]+', x['id'])]
        candidate = ids[0][:100] if ids else 'κανένα άλλο στα αποτελέσματα'
    except Exception:
        candidate = 'κατάλογος μη διαθέσιμος'
    # Search only; Windows policy selects the update service. Never download/install.
    script = '''$ErrorActionPreference='Stop';$s=(New-Object -ComObject Microsoft.Update.Session).CreateUpdateSearcher();$r=$s.Search("IsInstalled=0 and Type='Driver' and IsHidden=0");if($r.ResultCode -ne 2){exit 1};@($r.Updates | Where-Object {$_.DriverClass -eq 'Firmware'}).Count'''
    try:
        result = subprocess.run(['powershell.exe','-NoProfile','-NonInteractive','-Command',script], capture_output=True, timeout=45, check=True, creationflags=subprocess.CREATE_NO_WINDOW)
        count = int(result.stdout.strip()); firmware = f'{count} διαθέσιμες μέσω Windows Update'
    except Exception:
        firmware = 'έλεγχος μη διαθέσιμος'
    return f'Meta OmniASR: {model}. Υποψήφιο ASR (αδοκίμαστο): {candidate}. Firmware: {firmware}.'
