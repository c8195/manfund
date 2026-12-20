export function approvedReelUrl(value) {
  const url = new URL(String(value));
  if(url.protocol!=='https:' || url.username || url.password || url.port) throw new Error('INVALID_REEL_URL');
  const host=url.hostname.toLowerCase();
  const id=host==='youtu.be' ? url.pathname.slice(1) : ['youtube.com','www.youtube.com'].includes(host) && url.pathname==='/watch' ? url.searchParams.get('v') : null;
  if(id && /^[A-Za-z0-9_-]{11}$/.test(id)) return 'https://www.youtube.com/watch?v='+id;
  if(['vimeo.com','www.vimeo.com'].includes(host) && /^\/[0-9]{1,12}$/.test(url.pathname)) return 'https://vimeo.com'+url.pathname;
  throw new Error('INVALID_REEL_URL');
}
