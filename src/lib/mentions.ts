export type Mention={_id:string;email:string;username?:string;originalUsername?:string};
export type MentionPart={text:string;userId?:string};

// Look up tokens from the comment, never compile a regexp from the directory.
// Try the longest match first since punctuation can itself be part of an email.
export function* mentionTokens(body:string){
 for(const match of body.matchAll(/(?:^|\s)@(\S+)/g)){
  const word=match[1],start=match.index+match[0].length-word.length-1;
  for(let end=Math.min(word.length,254);end>0;end--){
   const next=word[end];
   if(next&&!/[,!?;:)]/.test(next)&&!(next==='.'&&(!word[end+1]||/[,!?;:)]/.test(word[end+1]))))continue;
   const text=word.slice(0,end);
   yield {start,text,key:text.toLowerCase()};
  }
 }
}

export function mentionIndex(mentions:Mention[]){
 const index=new Map<string,Mention>();
 for(const person of mentions){
  if(!/^[a-f0-9]{24}$/.test(person._id))continue;
  index.set(person.email.toLowerCase(),person);
  const handle=person.originalUsername??person.username;
  if(handle)index.set(handle.toLowerCase(),person);
 }
 return index;
}

export function mentionParts(body:string,mentions:Mention[]|Map<string,Mention>=[]):MentionPart[]{
 const index=Array.isArray(mentions)?mentionIndex(mentions):mentions;
 if(!index.size)return [{text:body}];
 const parts:MentionPart[]=[];
 let cursor=0;
 for(const {start,text,key} of mentionTokens(body)){
  if(start<cursor)continue;
  const person=index.get(key);
  if(!person)continue;
  if(start>cursor)parts.push({text:body.slice(cursor,start)});
  parts.push({text:'@'+(person.username||text),userId:person._id});
  cursor=start+text.length+1;
 }
 if(cursor<body.length)parts.push({text:body.slice(cursor)});
 return parts;
}

export function mentionQuery(text:string,caret:number){
 return /(?:^|\s)@([^\s]*)$/.exec(text.slice(0,caret))?.[1]?.toLowerCase();
}

export type Participant=Mention & {firstName?:string;lastName?:string;name?:string;guest?:boolean;avatarUrl?:string|null;avatarColor?:string|null};
export type GuestPage={guests:Participant[];next?:string};
export type GuestSearch=(query:string,after:string)=>Promise<GuestPage>;

export function matchingParticipants(people:Participant[],query:string|undefined){
 if(query===undefined)return [];
 const prefix=query.toLowerCase();
 return people.filter(person=>[person.username,person.firstName,person.lastName,person.name,person.email]
  .some(value=>value?.toLowerCase().startsWith(prefix)));
}

export function insertMention(input:HTMLTextAreaElement,username:string){
 const end=input.selectionStart;
 const trigger=/(?:^|\s)(@\S*)$/.exec(input.value.slice(0,end));
 if(trigger){
  const space=/^\s/.test(input.value.slice(end))?'':' ';
  input.setRangeText('@'+username+space,end-trigger[1].length,end,'end');
  input.focus({preventScroll:true});
 }
 return input.value;
}
