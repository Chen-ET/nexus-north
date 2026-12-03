import { createServer } from 'node:http'
import { once } from 'node:events'
export async function notificationFixture(): Promise<{ url: string; close: () => void }> {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html><title>BRIDGE_PENDING</title><script>
      addEventListener('DOMContentLoaded', async () => {
        try {
          const api = window.nexusDesktop;
          if (!api) throw new Error('bridge missing');
          let navigated = false;
          api.onNavigate(target => { navigated = target.scope === '1:7' && target.route === '/tasks/1'; });
          if (!await api.setContext('1:7')) throw new Error('context rejected');
          const message = {scope:'1:7',id:'101',desktopNotification:true,title:'Fixture',body:'Local test',route:'/tasks/1'};
          if (await api.notify({...message,desktopNotification:false})) throw new Error('unselected channel accepted');
          if (await api.notify({...message,route:'https://evil.test'})) throw new Error('external route accepted');
          if (!await api.notify(message)) throw new Error('selected channel rejected');
          if (await api.notify(message)) throw new Error('duplicate accepted');
          await api.setContext('1:8');
          if (await api.notify({...message,id:'102'})) throw new Error('old account accepted');
          setTimeout(() => { document.title = navigated ? 'BRIDGE_OK' : 'BRIDGE_FAIL:navigate'; }, 100);
        } catch (error) { document.title = 'BRIDGE_FAIL:' + error.message; }
      });
    </script>`)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Fixture failed')
  return { url: `http://127.0.0.1:${address.port}/`, close: () => { server.closeAllConnections(); server.close() } }
}
