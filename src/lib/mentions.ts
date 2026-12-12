export type Mention={_id:string;email:string;username?:string;originalUsername?:string};
export type MentionPart={text:string;userId?:string};
export function mentionParts(body:string,mentions:Mention[]=[]):MentionPart[]{
 const people=mentions.filter(person=>/^[a-f0-9]{24}$/.test(person._id));
 if(!people.length)return [{text:body}];
 const byEmail=new Map<string,Mention>();
 for(const person of people){byEmail.set(person.email.toLowerCase(),person);const handle=person.originalUsername??person.username;if(handle)byEmail.set(handle.toLowerCase(),person);}
 const escaped=[...byEmail.keys()].sort((a,b)=>b.length-a.length).map(email=>email.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'));
 const pattern=new RegExp('(^|\\s)@('+escaped.join('|')+')(?=$|[\\s,!?;:)]|\\.(?=$|[\\s,!?;:)]))','gi');
 const parts:MentionPart[]=[];let cursor=0;
 for(const match of body.matchAll(pattern)){const start=match.index!+match[1].length;if(start>cursor)parts.push({text:body.slice(cursor,start)});parts.push({text:'@'+(byEmail.get(match[2].toLowerCase())?.username||match[2]),userId:byEmail.get(match[2].toLowerCase())?._id});cursor=start+match[2].length+1;}
 if(cursor<body.length)parts.push({text:body.slice(cursor)});return parts;
}

export function mentionQuery(text:string,caret:number){
 return /(?:^|\s)@([^\s]*)$/.exec(text.slice(0,caret))?.[1]?.toLowerCase();
}

export function insertMention(input:HTMLTextAreaElement,username:string){
 const end=input.selectionStart;
 const query=mentionQuery(input.value,end);
 if(query!==undefined){
  const space=/^\s/.test(input.value.slice(end))?'':' ';
  input.setRangeText('@'+username+space,end-query.length-1,end,'end');
  input.focus();
 }
 return input.value;
}
