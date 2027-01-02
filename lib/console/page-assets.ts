/**
 * Plain on purpose (v8.1 §24.9): system letters, black on white, the browser's own links and
 * buttons. No product colours, logo, icons, analytics or anything from another address.
 */
export const CSS = `/* // words-ok: style rules */
body{margin:0 auto;max-width:80rem;padding:1rem;font:1rem/1.5 system-ui,sans-serif;color:#000;background:#fff;overflow-wrap:break-word}
header{display:flex;flex-wrap:wrap;gap:.25rem 1.5rem;align-items:baseline;border-bottom:1px solid #000;padding-bottom:.5rem}
header form{margin-left:auto}
nav{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;padding:.75rem 0}
h1{font-size:1.4rem}h2{font-size:1.15rem;margin-top:2rem}h3{font-size:1rem}
.box{overflow-x:auto;max-width:100%}
table{border-collapse:collapse}
caption{text-align:left;font-weight:600;padding:.25rem 0}
th,td{border:1px solid #767676;padding:.4rem .6rem;text-align:left;vertical-align:top;white-space:nowrap}
td.wrap{white-space:normal;min-width:12rem}
label{display:block;margin:.75rem 0 .25rem}
label.tick{display:flex;gap:.5rem;align-items:flex-start}
label.tick input{width:1.25rem;height:1.25rem;flex:none;margin:.15rem 0 0}
input,select,textarea,button{font:inherit;color:inherit;max-width:100%;box-sizing:border-box}
input,select,textarea{width:24rem;padding:.4rem;border:1px solid #555}
input[type=number]{width:12rem}
.inline{display:flex;flex-wrap:wrap;gap:.5rem 1rem;align-items:flex-end}
.inline label{margin-top:0}.inline input,.inline select{width:14rem}
button{padding:.45rem .9rem;margin-top:.75rem;min-height:2.75rem}
main form:not(.inline)>button{display:block}
.inline button,header button,td button,.with button{margin-top:0}
td button{min-height:0;padding:.1rem .5rem}
.with{display:flex;gap:.5rem;max-width:32rem}.with input{flex:1;min-width:0}
.hint{margin:.25rem 0;color:#444;font-size:.95rem}
.bad{color:#b00000}
.said{border:1px solid #000;padding:.5rem .75rem}
.codes{font:1.1rem/1.8 ui-monospace,monospace;columns:2;max-width:22rem;padding-left:2.5rem}
.key{font-family:ui-monospace,monospace;font-size:1.05rem}
.qr{width:12rem;height:12rem}.qr svg{width:100%;height:100%}
details{margin:.75rem 0}summary{cursor:pointer;font-weight:600}
`;

/** Show and hide a password, copy a text, and one press per button. The pages work without it. */
export const SCRIPT = `/* // words-ok: code */
document.addEventListener("click",function(e){var b=e.target.closest("button[data-show],button[data-copy]");if(!b)return;
if(b.dataset.show){var i=document.getElementById(b.dataset.show),h=i.type==="password";i.type=h?"text":"password";b.textContent=h?"Hide":"Show";b.setAttribute("aria-pressed",String(h));return}
navigator.clipboard.writeText(b.dataset.copy).then(function(){var o=b.dataset.word||(b.dataset.word=b.textContent);b.textContent="Copied";setTimeout(function(){b.textContent=o},2000)})});
document.addEventListener("submit",function(e){var f=e.target;if(f.dataset.sent){e.preventDefault();return}if(f.method==="post")f.dataset.sent="1"});
addEventListener("pageshow",function(e){if(e.persisted)location.reload()});
`;
