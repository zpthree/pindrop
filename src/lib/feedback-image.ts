export function feedbackPng(image:CanvasImageSource,width:number,height:number){
 if(!width||!height)throw new Error('Could not read the screenshot.');
 const canvas=document.createElement('canvas');
 const context=canvas.getContext('2d');
 if(!context)throw new Error('Could not read the screenshot.');
 let scale=Math.min(1,2048/Math.max(width,height));
 for(let attempt=0;attempt<8;attempt++){
  canvas.width=Math.max(1,Math.round(width*scale));
  canvas.height=Math.max(1,Math.round(height*scale));
  context.drawImage(image,0,0,canvas.width,canvas.height);
  const screenshot=canvas.toDataURL('image/png');
  if(screenshot.startsWith('data:image/png;base64,')&&screenshot.length<=2796226)return screenshot;
  scale*=0.75;
 }
 throw new Error('Could not fit the screenshot within the 2 MB upload limit.');
}
