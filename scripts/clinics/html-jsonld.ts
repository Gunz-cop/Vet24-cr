import { parse, type DefaultTreeAdapterTypes } from 'parse5';

const MAX_SCRIPTS=16, MAX_NODES=16000, MAX_DEPTH=128;
/** Inert HTML5 parse: no browser, JS, network, DOM side effects or template content.
 * Documents are bounded by acquisition before entering this function. */
export function extractJsonLd(html:string):unknown[]{
  if(html.length>262144)throw Error('html_size_limit');
  const root=parse(html,{scriptingEnabled:true});
  const queue:{node:DefaultTreeAdapterTypes.Node;depth:number}[]=[{node:root,depth:0}];
  const documents:unknown[]=[];
  let visited=0;
  while(queue.length){
    const {node,depth}=queue.pop()!;
    if(++visited>MAX_NODES||depth>MAX_DEPTH)throw Error('html_tree_limit');
    if('tagName' in node){
      if(node.tagName==='template'||node.tagName==='noscript')continue;
      if(node.tagName==='script'){
        if(node.namespaceURI!=='http://www.w3.org/1999/xhtml')continue;
        const type=node.attrs.find(a=>a.name==='type')?.value.trim().toLowerCase();
        if(type!=='application/ld+json'||node.attrs.some(a=>a.name==='src'))continue;
        if(documents.length>=MAX_SCRIPTS)throw Error('jsonld_script_limit');
        const raw=node.childNodes.map(n=>n.nodeName==='#text'&&'value' in n?n.value:'').join('');
        documents.push(JSON.parse(raw));
        continue;
      }
    }
    if('childNodes' in node)for(let i=node.childNodes.length-1;i>=0;i--)queue.push({node:node.childNodes[i],depth:depth+1});
  }
  return documents;
}
