const url = `http://127.0.0.1:${process.env.TANDEM_PORT ?? 4517}`
try { await fetch(`${url}/api/shutdown`, { method: 'POST', headers: { 'x-tandem': '1' } }); console.log('Tandem is stopping. Running work is saved as interrupted.') }
catch { console.log('Tandem is not running.') }
