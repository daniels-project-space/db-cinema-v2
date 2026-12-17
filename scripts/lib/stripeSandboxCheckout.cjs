const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const browserSource=fs.readFileSync(path.join(__dirname,'../test-membership-browser.cjs'),'utf8');
const connect=new Function('require',browserSource.slice(0,browserSource.indexOf('const { ConvexHttpClient }'))+';return connect;')(require);
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function payTestCheckout(url,stripe,sessionId){
 const initial = await stripe.checkout.sessions.retrieve(sessionId);
 if (initial.livemode !== false || initial.status !== 'open' || initial.url !== url ||
     new URL(url).origin !== 'https://checkout.stripe.com') {
  throw Error('Refusing to enter test card details outside an open Stripe sandbox checkout.');
 }
 const profile=fs.mkdtempSync(path.join(os.tmpdir(),'dbc-stripe-test-checkout-'));
 const browser=spawn('/opt/google/chrome/chrome',['--headless=new','--no-sandbox','--disable-gpu','--remote-debugging-port=0',`--user-data-dir=${profile}`],{stdio:'ignore',detached:true});let client;
 try{
  let port;for(let i=0;i<150;i++){try{port=fs.readFileSync(path.join(profile,'DevToolsActivePort'),'utf8').split('\n')[0];break}catch{await wait(100)}}if(!port)throw Error('Test browser did not start');
  process.env.DBC_CDP_URL=`http://127.0.0.1:${port}`;client=await connect();await client.cmd('Page.enable');await client.cmd('Page.navigate',{url});
  let cardClient;
  let cardChooserClicked = false;
  for (let attempt = 0; attempt < 75 && !cardClient; attempt++) {
    if (await client.evaluate(`!!document.querySelector('[autocomplete="cc-number"], [name=cardNumber]')`)) {
      cardClient = client;
      break;
    }
    const chooser = await client.evaluate(`(() => {
      const element = document.getElementById('payment-method-label-card');
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {x:rect.x + 5,y:rect.y + 5};
    })()`);
    if (chooser && !cardChooserClicked) {
      cardChooserClicked = true;
      for (const type of ['mousePressed', 'mouseReleased']) {
        await client.cmd('Input.dispatchMouseEvent', {...chooser,type,button:'left',clickCount:1});
      }
    }
    const tabs = await fetch(`${process.env.DBC_CDP_URL}/json/list`).then(response => response.json());
    const paymentFrame = tabs.find(tab => tab.type === 'iframe' && new URL(tab.url).hostname === 'js.stripe.com' && tab.url.includes('/elements-inner-habanero-'));
    if (paymentFrame) {
      const frame = await connect(undefined, paymentFrame.id);
      if (await frame.evaluate(`!!document.querySelector('[autocomplete="cc-number"]')`)) cardClient = frame;
      else frame.close();
    }
    if (!cardClient) await wait(1000);
  }
  if (!cardClient) throw Error('Stripe sandbox card form did not load');
  try {
    async function type(selector,value,required = false) {
      const found = await cardClient.evaluate(`(() => {
        const input = document.querySelector(${JSON.stringify(selector)});
        if (!input) return false;
        input.focus();
        input.select();
        return true;
      })()`);
      if (found) await cardClient.cmd('Input.insertText',{text:value});
      else if (required) throw Error('Required sandbox card field missing: ' + selector);
    }
    const email = await cardClient.evaluate(`document.querySelector('input[type=email]')?.value`);
    if (!email) await type('input[type=email]', 'sandbox-renter@example.invalid');
    await type('[autocomplete="cc-number"], [name=cardNumber]','4242424242424242',true);
    await type('[autocomplete="cc-exp"], [name=cardExpiry]','1234',true);
    await type('[autocomplete="cc-csc"], [name=cardCvc]','123',true);
    await type('[autocomplete="cc-name"], [name=billingName]','Synthetic Renter');
    await cardClient.evaluate(`(() => {
      const country = document.querySelector('select[autocomplete="billing country"],select[name=billingCountry]');
      if (country && [...country.options].some(option => option.value === 'GB')) {
        country.value = 'GB';
        country.dispatchEvent(new Event('change', {bubbles:true}));
      }
    })()`);
    await type('input[autocomplete$="postal-code"], [name=billingPostalCode]','WC2N 5EJ');
    await cardClient.evaluate(`(() => {
      const button = document.querySelector('button[type=submit]');
      if (!button || button.disabled) throw Error('Stripe sandbox submit is unavailable');
      button.click();
    })()`);
  } finally {
    if (cardClient !== client) cardClient.close();
  }
  for(let i=0;i<90;i++){const session=await stripe.checkout.sessions.retrieve(sessionId);if(session.status==='complete'&&session.payment_status==='paid')return session;await wait(1000)}
  throw Error('Stripe test checkout did not complete; no live money involved');
 }finally{if(client)client.close();if(browser.pid)try{process.kill(-browser.pid,'SIGTERM')}catch(error){if(error.code!=='ESRCH')throw error}await new Promise(resolve=>browser.exitCode!==null||browser.signalCode!==null?resolve():browser.once('exit',resolve));await wait(500);fs.rmSync(profile,{recursive:true,force:true,maxRetries:10,retryDelay:100});}
}

module.exports = { payTestCheckout };
