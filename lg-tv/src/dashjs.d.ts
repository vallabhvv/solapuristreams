declare module 'dashjs/dist/dash.mediaplayer.min.js' {
  const dashjs: { MediaPlayer: () => { create: () => import('./services/engines').DashPlayer } };
  export default dashjs;
}
declare module 'dashjs/dist/dash.mss.min.js';
