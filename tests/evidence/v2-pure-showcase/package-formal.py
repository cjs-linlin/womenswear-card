"""Build and verify the mini-only formal candidate; --apply synchronizes it.

All removals are confined to the explicitly authorized formal mini program.
The previous formal directory is backed up before any synchronization.
"""
from pathlib import Path
import argparse
import hashlib
import json
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[3]
SOURCE = (ROOT / 'src/miniprogram').resolve()
FORMAL = (ROOT / '.tmp/v2-phase4-release/mini-formal').resolve()
TASK = (ROOT / '.tmp/v2-pure-showcase').resolve()
CANDIDATE = TASK / 'mini-formal-candidate'
BACKUP = TASK / 'formal-before'
EVIDENCE = ROOT / 'tests/evidence/v2-pure-showcase'
assert ROOT == Path('D:/AI-Workspace/Projects/服装平台').resolve()
assert FORMAL.is_relative_to(ROOT / '.tmp') and SOURCE.is_relative_to(ROOT / 'src')
assert TASK.is_relative_to(ROOT / '.tmp')

parser = argparse.ArgumentParser()
parser.add_argument('--apply', action='store_true')
args = parser.parse_args()

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

source_files = {file.relative_to(SOURCE).as_posix(): file for file in SOURCE.rglob('*')
                if file.is_file() and file.name != 'project.private.config.json'}
assert source_files
assert not any('/home/' in name or '/templates/' in name or '/media/' in name or '/catalog/' in name
               for name in source_files if name.startswith('pages/'))
for name, source in source_files.items():
    target = CANDIDATE / 'miniprogram' / name
    target.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(source, target)
for target in (CANDIDATE / 'miniprogram').rglob('*'):
    if target.is_file() and target.relative_to(CANDIDATE / 'miniprogram').as_posix() not in source_files:
        assert target.resolve().is_relative_to(CANDIDATE.resolve())
        target.unlink()

config = json.loads((FORMAL / 'project.config.json').read_text(encoding='utf-8-sig'))
assert config['appid'] == 'wxf7eea856245f7128'
config['miniprogramRoot'] = 'miniprogram/'
config.setdefault('setting', {})['urlCheck'] = True
(CANDIDATE / 'project.config.json').write_bytes((json.dumps(config, ensure_ascii=False, indent=2) + '\n').encode())
app = json.loads((CANDIDATE / 'miniprogram/app.json').read_text())
assert app['pages'] == ['pages/index/index', 'pages/card/index']
assert not app.get('subpackages') and not app.get('subPackages')

scan_files = [p for p in (CANDIDATE / 'miniprogram').rglob('*') if p.suffix in ['.js', '.wxml']]
for file in scan_files:
    text = file.read_text(encoding='utf-8')
    for forbidden in ['<web-view', '<textarea', '<form', 'wx.uploadFile', 'wx.chooseMedia', 'wx.chooseImage', 'wx.chooseVideo']:
        assert forbidden not in text, (file, forbidden)
    assert '18983' not in text and '18984' not in text and '127.0.0.1' not in text and 'localhost' not in text
assert not list(CANDIDATE.rglob('project.private.config.json'))

removed = []
if args.apply:
    if not BACKUP.exists():
        shutil.copytree(FORMAL, BACKUP)
    assert BACKUP.resolve().is_relative_to(TASK)
    formal_mini = FORMAL / 'miniprogram'
    for target in formal_mini.rglob('*'):
        assert target.resolve().is_relative_to(formal_mini.resolve())
        if target.is_file() and target.relative_to(formal_mini).as_posix() not in source_files:
            removed.append(target.relative_to(formal_mini).as_posix())
            target.unlink()
    for name in source_files:
        target = formal_mini / name
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(CANDIDATE / 'miniprogram' / name, target)
    shutil.copy2(CANDIDATE / 'project.config.json', FORMAL / 'project.config.json')
    private_config = FORMAL / 'project.private.config.json'
    if private_config.exists():
        assert private_config.resolve().parent == FORMAL
        private_config.unlink()
    for directory in sorted(formal_mini.rglob('*'), key=lambda p: len(p.parts), reverse=True):
        if directory.is_dir() and not any(directory.iterdir()):
            directory.rmdir()
    assert {f.relative_to(formal_mini).as_posix() for f in formal_mini.rglob('*') if f.is_file()} == set(source_files)
    assert all(digest(source) == digest(formal_mini / name) for name, source in source_files.items())

archive = ROOT / '.tmp/v2-phase4-release/phase4-miniprogram-pure-showcase.zip'
with zipfile.ZipFile(archive, 'w', zipfile.ZIP_DEFLATED) as package:
    for file in sorted(CANDIDATE.rglob('*')):
        if file.is_file():
            package.write(file, file.relative_to(CANDIDATE).as_posix())
with zipfile.ZipFile(archive) as package:
    assert len(package.namelist()) == len(source_files) + 1
    for name, source in source_files.items():
        assert package.read('miniprogram/' + name) == source.read_bytes()
manifest = {
    'applied': args.apply, 'source': str(SOURCE), 'candidate': str(CANDIDATE), 'formal': str(FORMAL),
    'backup': str(BACKUP), 'pages': app['pages'], 'sourceFiles': len(source_files),
    'urlCheck': True, 'appid': config['appid'], 'privateConfig': False,
    'contentAuthoringInterfacesAbsent': True, 'localApiReferencesAbsent': True,
    'removedFromFormal': removed, 'archive': str(archive), 'archiveSha256': digest(archive),
    'files': [{'path': name, 'sha256': digest(source)} for name, source in sorted(source_files.items())],
}
(EVIDENCE / 'formal-package.json').write_bytes((json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode())
print(json.dumps({key: value for key, value in manifest.items() if key not in ['files', 'removedFromFormal']}, ensure_ascii=False))
