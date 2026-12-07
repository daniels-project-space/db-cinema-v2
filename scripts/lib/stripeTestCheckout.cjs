const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const browserSource=fs.readFileSync(path.join(__dirname,'../test-membership-browser.cjs'),'utf8');
const connect=new Function('require',browserSource.slice(0,browserSource.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function payTestCheckout(url,stripe,sessionId){
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stripe-test-checkout-'));
 const browser=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore',detached:true});let client, embeddedForm;
 try{
  let port;for(let i=0;i<150;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break}catch{await wait(100)}}if(!port)throw Error('Test browser did not start');
  process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url});
  for (let attempt=0;attempt<90;attempt++) {
   const targets=await fetch(`${process.env.DBC_CDP_URL}/json/list`).then(response=>response.json());
   const frame=targets.find(target=>target.type==='iframe' && target.url.startsWith('https://js.stripe.com/v3/elements-inner-habanero-'));
   if(frame){embeddedForm=await connect(undefined,frame.id);break;}
   const legacyReady=await client.evaluate(`!!document.querySelector('#payment-method-label-card,input[name="cardNumber"]')`);
   if(legacyReady)break;
   await wait(1000);
  }
  const form=embeddedForm??client;
  const cardName=embeddedForm?'number':'cardNumber';
  if(embeddedForm){
   for(let attempt=0;attempt<90;attempt++){
    const ready=await form.evaluate(`(()=>{
     if(document.querySelector('input[name="number"]'))return true;
     const option=Array.from(document.querySelectorAll('[role="radio"],[role="button"],[role="tab"]'))
      .find(element=>element.innerText.trim().startsWith('Card'));
     if(option?.getAttribute('aria-expanded')==='false')option.click();
     return false;
    })()`);
    if(ready)break;
    await wait(500);
   }
  }else{
   await form.evaluate(`document.getElementById('payment-method-label-card')?.click()`);
   for(let attempt=0;attempt<90;attempt++){
    if(await form.evaluate(`!!document.querySelector('input[name="cardNumber"]')`))break;
    await wait(500);
   }
  }
  async function type(name,value,required=false){
   const selector=`input[name="${name}"]`;
   const found=await form.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;e.focus();return true})()`);
   if(required&&!found)throw Error(`Stripe test checkout field not found: ${name}`);
   if(found)await form.cmd('Input.insertText',{text:value});
  }
  await type(cardName,'4242424242424242',true);
  await type(embeddedForm?'expiry':'cardExpiry','1234',true);
  await type(embeddedForm?'cvc':'cardCvc','123',true);
  await type(embeddedForm?'name':'billingName','Synthetic Renter');
  await type(embeddedForm?'postalCode':'billingPostalCode','WC2N 5EJ');
  await form.evaluate(`(()=>{const b=document.querySelector('button[type="submit"]');if(!b)throw Error('Missing Stripe test submit');b.click()})()`);
  for(let i=0;i<90;i++){
   const session=await stripe.checkout.sessions.retrieve(sessionId);
   const cardSetupCompleted=session.mode==='setup'&&session.payment_status==='no_payment_required';
   if(session.status==='complete'&&(session.payment_status==='paid'||cardSetupCompleted))return session;
   await wait(1000);
  }
  throw Error('Stripe test checkout did not complete; no live money involved');
 }finally{embeddedForm?.close();client?.close();if(browser.pid)try{process.kill(-browser.pid,'SIGTERM')}catch(error){if(error.code!=='ESRCH')throw error}await new Promise(resolve=>browser.exitCode!==null||browser.signalCode!==null?resolve():browser.once('exit',resolve));await wait(500);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}
module.exports={payTestCheckout};
