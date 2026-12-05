// Explicit known-shortener policy, not an exhaustive classifier of redirects.
const knownShortenerHosts=['linkzip.uk','bit.ly','tinyurl.com','t.co','ow.ly','buff.ly','rebrand.ly','cutt.ly','is.gd','goo.gl','shorturl.at','rb.gy'] as const;
export function isKnownShortenerHost(host:string):boolean{
 const normalized=host.toLowerCase().replace(/\.$/,'');
 return knownShortenerHosts.some(domain=>normalized===domain||normalized.endsWith('.'+domain));
}
export function isKnownShortenerHref(href:string):boolean{
 try{return isKnownShortenerHost(new URL(href).hostname);}catch{return false;}
}
