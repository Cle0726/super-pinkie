// Only the hosted test process can request these two actions. The SDK is
// deliberately unavailable: every gesture has to reach the real path worker.
import {createInterface} from 'node:readline';
import {createCuaComputerTool} from '../../services/mode-architecture/computer-tool.mjs';
if(process.platform!=='win32'||process.env.GITHUB_REF!=='refs/heads/feat/pc-parallel-io'||
  process.env.RUNNER_ENVIRONMENT!=='github-hosted'||process.env.GITHUB_ACTIONS!=='true')throw Error('Hosted branch only');
const owner={epoch:1,run(){throw Error('Unexpected SDK call');}};
const tool=createCuaComputerTool({sessionKey:'hosted-extra'},undefined,{},owner);
for await(const line of createInterface({input:process.stdin})){
  const params=JSON.parse(line);
  if(!['window_path_view','window_path'].includes(params.action))throw Error('Unexpected action');
  const response=await tool.execute('cloud',params,AbortSignal.timeout(24000));
  const data=response.content.find(c=>c.type==='image')?.data;
  console.log(JSON.stringify({...response.details,data}));
}
