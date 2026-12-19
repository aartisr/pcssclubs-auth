export const labStyles = String.raw`
:root{
font-family:Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
color:#eef2ff;
background:#090e1b;
font-synthesis:none}
*{
box-sizing:border-box}
body{
margin:0;
min-width:320px;
background:radial-gradient(ellipse 70% 35% at 17% 0%,#233a6680,transparent),radial-gradient(ellipse 50% 30% at 90% 13%,#642e5270,transparent),#090e1b;
min-height:100vh}
button,input,select{
font:inherit}
button{
cursor:pointer}
button:disabled{
cursor:not-allowed;
opacity:.52}
a{
color:#a8c8ff;
text-decoration:none}
a:hover{
text-decoration:underline}
.shell{
max-width:1160px;
margin:auto;
padding:0 26px 64px}
.topbar{
height:74px;
display:flex;
align-items:center;
justify-content:space-between;
border-bottom:1px solid #ffffff20}
.brand{
display:flex;
align-items:center;
gap:11px;
font-weight:760;
letter-spacing:-.035em}
.mark{
width:33px;
height:33px;
display:grid;
place-items:center;
border-radius:10px;
background:linear-gradient(135deg,#e9c267,#d06d86);
color:#1b1730;
font-size:22px}
.topbar-right{
display:flex;
align-items:center;
gap:18px;
color:#a9b6cf;
font-size:12px}
.environment{
border:1px solid #ffffff2b;
padding:7px 10px;
border-radius:999px;
text-transform:uppercase;
letter-spacing:.12em;
font-size:10px}
.env-dot{
display:inline-block;
width:7px;
height:7px;
background:#77d7b1;
border-radius:50%;
margin-right:7px;
box-shadow:0 0 12px #77d7b1}
.hero{
padding:65px 0 38px;
max-width:820px}
.eyebrow{
text-transform:uppercase;
color:#b8c8e9;
letter-spacing:.18em;
font-size:10px;
font-weight:800;
margin:0 0 12px}
.hero .eyebrow{
color:#f1c574}
.hero h1{
font-size:clamp(43px,6vw,76px);
line-height:1.03;
letter-spacing:-.065em;
margin:0 0 19px;
font-weight:790}
.hero h1 em{
font-style:normal;
background:linear-gradient(92deg,#f3c673 3%,#e995a8 42%,#9cbfff 95%);
background-clip:text;
color:transparent}
.hero p{
max-width:650px;
color:#b7c2d9;
font-size:16px;
line-height:1.68;
margin:0}
.status-strip{
display:flex;
flex-wrap:wrap;
gap:10px;
margin:30px 0 10px}
.status-strip span{
background:#111a2b;
border:1px solid #ffffff1e;
border-radius:999px;
padding:8px 12px;
color:#b9c9e4;
font-size:11px}
.status-strip strong{
color:#e9f0ff}
.workspace{
display:grid;
grid-template-columns:1.08fr .92fr;
gap:18px;
align-items:start}
.client-admin{margin-top:18px}
.admin-forms{display:grid;grid-template-columns:1fr 1fr;gap:24px}
.admin-forms form+form{border-left:1px solid #ffffff24;padding-left:24px}
.admin-forms h3,.issued-secret h3{font-size:16px;margin:0 0 14px}
.issued-secret{border:1px solid #6bd2aa70;background:#6bd2aa16;border-radius:14px;padding:18px;margin:18px 0 26px}
.issued-secret p{font-size:12px;line-height:1.6;overflow-wrap:anywhere}
.panel,.result-panel{
background:linear-gradient(155deg,#182238ef,#111a2bed);
border:1px solid #ffffff24;
border-radius:22px;
box-shadow:0 20px 65px #02061455;
padding:30px}
.panel-heading{
display:flex;
align-items:start;
justify-content:space-between;
gap:12px;
margin-bottom:12px}
.panel h2,.result-panel h2{
font-size:25px;
letter-spacing:-.045em;
margin:0;
line-height:1.13}
.tiny-badge,.pill{
white-space:nowrap;
border:1px solid #e5b66f55;
color:#f0c980;
background:#e5b66f17;
border-radius:999px;
padding:7px 10px;
font-size:10px;
font-weight:750}
.tiny-badge.ready,.pill-good{
border-color:#6bd2aa70;
color:#83e0b8;
background:#6bd2aa16}
.pill-warn{
border-color:#f4b17170;
color:#f4bf86;
background:#f4b17116}
.lead{
font-size:13px;
line-height:1.6;
color:#b0bed8;
margin:0 0 24px}
.field{
margin:0 0 18px}
label{
display:block;
font-size:12px;
font-weight:720;
color:#e1e9fb;
margin-bottom:8px}
.optional{
font-size:10px;
color:#8e9db7;
font-weight:500}
input,select{
width:100%;
color:#eef4ff;
background:#0b1323;
border:1px solid #ffffff2b;
border-radius:11px;
padding:13px 14px;
outline:none;
min-height:46px}
input:focus{
border-color:#a7bfff;
box-shadow:0 0 0 3px #90abed27}
input::placeholder{
color:#798ba6}
input[type=checkbox]{width:auto;min-height:auto;margin-right:8px}
small,.fine-print{
display:block;
color:#8e9cb4;
font-size:11px;
line-height:1.55;
margin-top:7px}
.primary,.secondary{
display:flex;
align-items:center;
justify-content:space-between;
gap:20px;
width:100%;
border:0;
border-radius:11px;
min-height:49px;
padding:12px 16px;
font-weight:760;
font-size:12px}
.primary{
background:#f0c879;
color:#211729;
box-shadow:0 8px 28px #e5ae5730}
.primary:hover{
background:#ffdc96}
.secondary{
border:1px solid #9fbafb80;
background:#95b3f31a;
color:#d9e6ff}
.secondary:not(:disabled):hover{
background:#95b3f336}
.steps{
list-style:none;
padding:0;
margin:10px 0 22px}
.steps li{
display:flex;
gap:13px;
padding:15px 0;
border-top:1px solid #ffffff19}
.steps li>span{
flex:none;
display:grid;
place-items:center;
width:26px;
height:26px;
border:1px solid #ffffff40;
border-radius:8px;
color:#f2ca7d;
font-size:11px}
.steps strong{
font-size:12px}
.steps p{
font-size:11px;
color:#9daecb;
line-height:1.5;
margin:4px 0 0}
.simulation{
position:relative;
overflow:hidden}
.simulation:before{
content:"";
position:absolute;
width:210px;
height:210px;
border-radius:50%;
background:#6186d222;
filter:blur(45px);
right:-70px;
top:-80px;
pointer-events:none}
.result-panel{
margin-top:18px;
margin-bottom:18px}
.result-list{
list-style:none;
padding:0;
margin:18px 0 0}
.result-row{
display:flex;
align-items:flex-start;
gap:12px;
padding:15px 0;
border-top:1px solid #ffffff1b}
.result-row strong{
font-size:12px}
.result-row p{
color:#9eacc4;
font-size:11px;
margin:4px 0 0;
line-height:1.5}
.result-icon{
display:grid;
place-items:center;
width:25px;
height:25px;
border-radius:50%;
font-size:13px;
font-weight:bold;
flex:none}
.result-icon.pass{
color:#83e0b8;
background:#71d6aa27}
.result-icon.fail{
color:#ffcc93;
background:#ed9e6925}
.result-state{
margin-left:auto;
text-transform:uppercase;
letter-spacing:.12em;
font-size:9px;
font-weight:800;
padding-top:6px}
.result-state.good{
color:#83e0b8}
.result-state.attention{
color:#ffca91}
.notice{
display:flex;
gap:10px;
align-items:start;
padding:13px 16px;
border-radius:11px;
margin:0 0 18px;
font-size:12px;
line-height:1.5}
.notice p{
margin:0}
.notice-success{
border:1px solid #78dcb360;
background:#78dcb31a;
color:#c8f2dc}
.notice-warn{
border:1px solid #eeba7a70;
background:#eeba7a15;
color:#f0d1a7}
.gate{
max-width:500px}
.gate p:not(.eyebrow){
color:#acbad2;
font-size:13px;
line-height:1.6}
.gate form{
margin-top:20px}
.gate button{
margin-top:15px}
.icon-tile{
display:grid;
place-items:center;
width:40px;
height:40px;
border-radius:12px;
background:#f1c879;
color:#262038;
margin-bottom:22px;
font-size:25px}
.foot{
display:flex;
justify-content:space-between;
gap:20px;
border-top:1px solid #ffffff1e;
margin-top:34px;
padding-top:22px;
color:#8e9ab2;
font-size:11px;
line-height:1.5}
.foot strong{
color:#d9e4fa}
.mono{
font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.security{
display:flex;
align-items:center;
gap:7px}
.security span{
color:#8de4bd}
@media(max-width:820px){
.workspace{
grid-template-columns:1fr}
.admin-forms{grid-template-columns:1fr}
.admin-forms form+form{border-left:0;border-top:1px solid #ffffff24;padding-left:0;padding-top:24px}
.hero{
padding-top:46px}
.panel,.result-panel{
padding:23px}
}
@media(max-width:500px){
.shell{
padding:0 17px 44px}
.topbar-right .mono{
display:none}
.hero h1{
font-size:43px}
.hero p{
font-size:14px}
.panel-heading{
flex-wrap:wrap}
.foot{
display:block}
.foot>*{
display:block;
margin-bottom:9px}
}
@media(prefers-reduced-motion:no-preference){
.panel,.result-panel{
animation:rise .45s ease both}
@keyframes rise{
from{
opacity:0;
transform:translateY(12px)}
to{
opacity:1;
transform:translateY(0)}
}
}

.brand-sub { color: #96a8c9; font-weight: 500; }

/* A single task at a time, with supporting checks below the current action. */
.shell{max-width:1040px}
.hero{max-width:760px;padding:56px 0 30px}
.hero h1{font-size:clamp(38px,5.5vw,64px);line-height:1.08;letter-spacing:-.05em}
.hero p{font-size:17px;line-height:1.6;color:#c9d4e8}
.eyebrow{font-size:12px;letter-spacing:.12em}
.status-strip{list-style:none;padding:0;display:grid;grid-template-columns:repeat(3,1fr);gap:12px;margin:28px 0 0}
.status-strip li{display:flex;align-items:center;gap:10px;padding:13px 14px;background:#101a2b;border:1px solid #ffffff26;border-radius:13px;color:#b9c9e4;font-size:14px}
.status-strip li.current{border-color:#e9c87988;background:#e9c87914;color:#fff2d3}
.status-strip strong{display:grid;place-items:center;flex:none;width:27px;height:27px;border-radius:50%;background:#ffffff1a;color:#fff;font-size:13px}
.status-strip .current strong{background:#f0c879;color:#211729}
.journey{display:grid;grid-template-columns:minmax(0,1fr);gap:20px;max-width:760px}
.journey>.panel{margin:0}
.panel,.result-panel{padding:32px;border-radius:20px}
.panel h2,.result-panel h2{font-size:clamp(24px,3vw,30px);line-height:1.22}
.lead{font-size:16px;line-height:1.6;color:#c3cfe2}
label{font-size:15px;margin-bottom:9px}
input,select{min-height:52px;font-size:16px;border-color:#ffffff50}
input:focus-visible,select:focus-visible,button:focus-visible,a:focus-visible,summary:focus-visible{outline:3px solid #f0c879;outline-offset:3px}
.primary,.secondary{min-height:54px;font-size:16px;padding:13px 18px}
.tiny-badge,.pill{font-size:12px;letter-spacing:0;padding:8px 11px}
small,.fine-print{font-size:13px;line-height:1.55;color:#b5c2d8}
.result-panel{max-width:760px;margin:0 0 20px}
.result-row strong{font-size:15px}
.result-row p{font-size:14px;color:#b8c5d9}
.result-state{font-size:11px;letter-spacing:.05em}
.notice{max-width:760px;padding:16px 18px;font-size:15px}
.signed-in{display:flex;align-items:center;gap:9px;color:#a8ebcb;font-weight:700;font-size:15px;margin:0 0 20px}
.signed-in span{display:grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#6bd2aa25}
.how-it-works,.advanced{border-top:1px solid #ffffff29;margin-top:24px;padding-top:18px}
summary{cursor:pointer;color:#d9e6ff;font-size:14px;font-weight:700}
details p{color:#b5c2d8;font-size:14px;line-height:1.6}
.create-form{max-width:580px}
.create-form h3,.advanced h3{font-size:20px;letter-spacing:-.02em;margin:0 0 12px}
.create-form>.fine-print{margin-bottom:22px}
.advanced form{max-width:580px;padding-top:24px}
.admin-link{margin:24px 0 0;font-size:14px}
.issued-secret{border-width:2px;background:#6bd2aa1d;padding:24px}
.issued-secret h3{font-size:25px;margin:0 0 8px}
.issued-secret p:not(.eyebrow){font-size:15px}
.issued-secret input{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.gate{max-width:600px}
.gate p:not(.eyebrow){font-size:16px}
.skip-link{position:absolute;top:-100px;left:16px;z-index:5;background:#f0c879;color:#211729;padding:10px 16px;border-radius:8px;font-weight:700}
.skip-link:focus{top:10px}
.primary:hover{text-decoration:none}
.unavailable{border:1px solid #f4b17170;background:#f4b17116;color:#f5d2a3;border-radius:11px;padding:14px 16px;font-size:14px;line-height:1.5}
@media(max-width:700px){.status-strip{grid-template-columns:1fr}.hero{padding-top:40px}.panel,.result-panel{padding:24px}}
@media(max-width:500px){.shell{padding:0 17px 44px}.hero h1{font-size:39px}.hero p{font-size:16px}.panel-heading{align-items:flex-start}.tiny-badge{white-space:normal}}
`;
