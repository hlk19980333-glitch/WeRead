from pathlib import Path
import shutil, subprocess, sys, json, tempfile, os
from core_overlay import apply_overlay

if sys.argv[1:] not in ([], ['--core-only'], ['--test-only']):
    raise SystemExit('usage: build.py [--core-only | --test-only]')
W=Path(__file__).resolve().parent
R=W.parent
D=R/'desktop'
B=Path(tempfile.mkdtemp(dir=R/'build')) if (R/'build').is_dir() else None
if not B:
    (R/'build').mkdir(exist_ok=True)
    B=Path(tempfile.mkdtemp(dir=R/'build'))
def patch(file,a,b):
    text=file.read_text(encoding='utf8'); assert a in text,a
    file.write_text(text.replace(a,b,1),encoding='utf8')
shutil.copytree(R/'src',B/'src')
package=B/'src/gzhreader_core'
shutil.copy2(W/'local_publish.py',package/'local_publish.py')
resolver=package/'providers/resolver.py'
patch(resolver,'page = context.pages[0] if context.pages else context.new_page()', '''# Use a dedicated tab: the browser may dispose of its startup tab.
                    page = context.new_page()
                    page.bring_to_front()''')
patch(resolver,'                        except PlaywrightError as exc:\n                            raise ValueError("识别窗口已关闭，请重新尝试") from exc', '''                        except PlaywrightError:
                            if page.is_closed() or not browser.is_connected():
                                raise
                            # The document can disappear briefly during navigation.
                            time.sleep(0.35)
                            continue
                        if last_url in ('about:blank', 'chrome://newtab/', 'edge://newtab/') or not last_html.strip():
                            page.wait_for_timeout(400)
                            continue''')
patch(resolver,'                    return last_html, last_url\n                finally:', '''                    if not last_html or last_url == 'about:blank':
                        raise ValueError('文章页面未加载，请在微信中重新复制文章链接')
                    return last_html, last_url
                except PlaywrightError as exc:
                    if not browser.is_connected() or ('page' in locals() and page.is_closed()):
                        raise ValueError('识别页或浏览器已退出，请重新打开文章后再试') from exc
                    raise ValueError('浏览器未能加载文章，请检查网络或重新复制文章链接') from exc
                finally:''')
patch(package/'credentials.py','os.replace(temporary, self.root /', 'from .local_publish import publish\n            publish(temporary, self.root /')
patch(package/'briefing.py','temporary.replace(path)', 'from .local_publish import publish\n            publish(temporary, path)')
subprocess.run([sys.executable,'-c', '''from gzhreader_core.credentials import CredentialVault
from pathlib import Path
from unittest.mock import patch
v=CredentialVault(Path.cwd()/'fixture')
err=OSError();err.winerror=17
for value in ('first', 'shorter test', '2'):
    with patch('gzhreader_core.local_publish.os.replace',side_effect=err):
        v.save('sample',{'value':value})
    assert v.load('sample')=={'value':value}
assert not list(v.root.glob('*.tmp'))
print('isolated WinError 17 tests passed')'''],cwd=B,env=dict(os.environ,PYTHONPATH=str(B/'src')),check=True)
patch(B/'src/gzhreader_core/storage.py','            temporary.replace(target)', '''            try:
                temporary.replace(target)
            except OSError as exc:
                if getattr(exc, 'winerror', None) != 17:
                    raise
                # Filter drivers can reject same-directory renames. Keep startup available.
                try:
                    import shutil
                    with target.open('xb') as dest, temporary.open('rb') as src:
                        shutil.copyfileobj(src, dest)
                except FileExistsError:
                    pass
                except OSError:
                    target.unlink(missing_ok=True)
                    raise''')
apply_overlay(package)
subprocess.run([sys.executable, '-B', W/'tests/test_body_cache.py'], cwd=B, check=True,
               env=dict(os.environ, PYTHONPATH=str(B/'src'), LOCALAPPDATA=str(B), USERPROFILE=str(B)))
if '--test-only' in sys.argv:
    print('Isolated core tests OK', B, flush=True)
    raise SystemExit(0)
subprocess.run([sys.executable,'-m','PyInstaller','--log-level','ERROR','--onedir','--console','-n','reader','--paths',str(B/'src'),'--collect-all','readability','--collect-all','chardet','--collect-all','tzdata','--hidden-import','playwright.sync_api','--specpath',str(B),'--distpath',str(B/'out'),'--workpath',str(B/'cache'),str(B/'src/gzhreader_core/sidecar.py')],cwd=B,check=True)
core=B/'out/reader'
for attempt in range(2):
    test=subprocess.run([core/'reader.exe'],input=json.dumps(dict(jsonrpc='2.0',method='app.bootstrap',id=1))+'\n',encoding='utf8',stdout=subprocess.PIPE,timeout=30,env=dict(os.environ,LOCALAPPDATA=str(B),USERPROFILE=str(B)),check=True)
    assert any('dashboard' in json.loads(line).get('result',{}) for line in test.stdout.splitlines()),test.stdout[:200]
print('bootstrap OK',B,flush=True)
if '--core-only' not in sys.argv:
    subprocess.run(['node',W/'pack.cjs',core],cwd=W,check=True)
