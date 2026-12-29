if(process.env.GITHUB_ACTIONS!=='true'||process.env.RUNNER_ENVIRONMENT!=='github-hosted')throw Error('Hosted Actions only');
export {backgroundDrag} from './duet-pad.mjs';
