import type {ClinicLinkField} from '../../src/lib/clinic-links.ts';

/** H34 (H33-05) — field-aware SEMANTIC pre-filter for link candidates.
 *
 * The syntactic gate (parsedClinicReviewHref + shortener list) accepts any public
 * https URL. This module rejects, per field, URL families that are known NOT to be
 * the thing the field means: messaging deep links, personal documents and files,
 * map listings, social posts instead of profiles, and paths that carry a phone
 * number. It is a deny-list plus a positive host rule for social fields.
 *
 * It is NOT a semantic proof. A URL that passes can still be a personal profile,
 * another business or contain private data without a recognizable pattern: the
 * human editorial review stays the mandatory gate (H-11 #2). Pure, no I/O.
 *
 * H36 (H35-05): Google map and place families are recognized STRUCTURALLY in every regional
 * form (google.<cc>, google.co.<cc>, google.com.<cc>, maps.google.*, g.page, Business Profile
 * share links), not only on google.com. That closes the families H35 reproduced; it still does
 * not make this list complete, and `linkSemanticGuarantee` says so to any caller. */
export type LinkSemanticReason='messaging_link'|'document_or_file'|'map_listing'|'search_or_redirect'|'wrong_platform'|'not_a_profile'|'phone_in_path'|'email_in_path'|'private_marker';
/** What a pass means: only that no listed family matched. Never a semantic proof. */
export const linkSemanticGuarantee='deny_list_only_not_a_semantic_proof' as const;

const hostKey=(host:string)=>host.toLowerCase().replace(/\.$/,'').replace(/^(?:www|m|mobile|web)\./,'');
const under=(host:string,domain:string)=>host===domain||host.endsWith('.'+domain);

// Messaging deep links open a chat with a person or number: never a website or profile.
const MESSAGING=['wa.me','whatsapp.com','wa.link','t.me','telegram.me','telegram.org','m.me','messenger.com','signal.me','line.me','viber.com'];
// Personal documents, files and form/cloud storage: never a clinic website.
const DOCUMENTS=['docs.google.com','drive.google.com','forms.gle','dropbox.com','onedrive.live.com','1drv.ms','icloud.com','box.com','wetransfer.com','we.tl','scribd.com','issuu.com'];
// Map listings describe a place, not the clinic's own site.
const MAPS=['maps.google.com','maps.app.goo.gl','goo.gl/maps','waze.com','ul.waze.com','maps.apple.com','openstreetmap.org','bing.com/maps'];
// Social platforms belong to their own field, never to `web`.
const SOCIAL=['facebook.com','fb.com','fb.me','instagram.com','instagr.am','tiktok.com','x.com','twitter.com','linkedin.com','youtube.com','youtu.be','threads.net'];

// Google's own web hosts in every regional form: google.com, google.<cc>, google.co.<cc>, google.com.<cc>.
const GOOGLE=/(?:^|\.)google\.(?:com|[a-z]{2}|co\.[a-z]{2}|com\.[a-z]{2})$/;
// Google place listings and their share links: a Business Profile, never the clinic's own site.
const GOOGLE_PLACES=['g.page','maps.app.goo.gl','goo.gl/maps','g.co/kgs','share.google','business.google.com','business.site'];
/** Map/place listing on any Google family, or a Google search/redirect page. */
function googleIssue(host:string,path:string):LinkSemanticReason|null{
 if(listed(GOOGLE_PLACES,host,path))return 'map_listing';
 if(!GOOGLE.test(host))return null;
 const first=path.split('/').filter(Boolean)[0]?.toLowerCase()??'';
 // maps.google.<any>, local.google.<any> and /maps, /local on any Google host.
 if(/^(?:maps|local)\./.test(host)||['maps','local'].includes(first))return 'map_listing';
 if(['url','search','webhp'].includes(first))return 'search_or_redirect';
 return null;
}
const decoded=(value:string)=>{try{return decodeURIComponent(value);}catch{return value;}};
// Exactly eight digits, optionally split in 4+4 and prefixed by +506 (a Costa Rica number). Longer
// digit runs (numeric page or post IDs) are not matched here.
const phoneLike=(path:string)=>/(?<!\d)(?:\+?506[\s._-]?)?\d{4}[\s._-]?\d{4}(?!\d)/.test(path);
const listed=(list:readonly string[],host:string,path:string)=>list.some(entry=>{
 const slash=entry.indexOf('/');
 if(slash<0)return under(host,entry);
 return under(host,entry.slice(0,slash))&&(path+'/').toLowerCase().startsWith(entry.slice(slash)+'/');
});

/** Returns null when the URL is acceptable as a CANDIDATE for `field`, or a fixed reason code. */
export function linkSemanticIssue(field:ClinicLinkField,value:string):LinkSemanticReason|null{
 let url:URL;
 try{url=new URL(value);}catch{return 'wrong_platform';}
 const host=hostKey(url.hostname),path=decoded(url.pathname);
 if(/private[-_]?marker/i.test(decoded(value)))return 'private_marker';
 if(listed(MESSAGING,host,path))return 'messaging_link';
 // Before the path heuristics: a map URL such as /maps/@9.9,-84.1 is a listing, not an e-mail.
 if(field==='web'){const google=googleIssue(host,path);if(google)return google;}
 if(/@/.test(path)||/^\/?mailto:/i.test(path))return 'email_in_path';
 if(phoneLike(path))return 'phone_in_path';
 if(field==='web'){
  if(listed(MAPS,host,path))return 'map_listing';
  if(listed(DOCUMENTS,host,path))return 'document_or_file';
  if(listed(SOCIAL,host,path))return 'wrong_platform';
  return null;
 }
 const platform=field==='facebook'?['facebook.com']:['instagram.com'];
 if(!platform.some(p=>under(host,p)))return 'wrong_platform';
 const first=path.split('/').filter(Boolean)[0]?.toLowerCase()??'';
 // Posts, media, groups, events, stories and search results are not a clinic profile.
 const nonProfile=field==='facebook'
  ?['groups','events','photo','photo.php','photos','story.php','permalink.php','watch','reel','reels','posts','marketplace','search','hashtag','media','video.php','stories','login','help','gaming']
  :['p','reel','reels','tv','stories','explore','direct','accounts','about'];
 if(nonProfile.includes(first))return 'not_a_profile';
 return null;
}
