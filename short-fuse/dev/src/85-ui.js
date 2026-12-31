
    /* ================================================================ *
     * HUD, CONTROLS AND SCREENS
     * One DOM layer over the canvas. Text and controls sit inside the content safe area;
     * the stick and FIRE use the bottom corners beside Plethora's logo button.
     * ================================================================ */
    const HUD_CSS = `
.sf{position:absolute;inset:0;overflow:hidden;color:#f4efe4;font-family:"SF Inter",system-ui,sans-serif;font-size:13px;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:none}
.sf *{box-sizing:border-box}
.sf b,.sf .n{font-family:"SF Bebas","SF Inter",sans-serif;font-weight:400;letter-spacing:.04em}
.sf [hidden]{display:none!important}
.sf-top{position:absolute;left:calc(var(--sl) + 124px);right:calc(var(--sr) + 8px);top:calc(var(--st) + 6px);display:flex;align-items:center;justify-content:center;gap:9px;text-shadow:0 1px 3px rgba(0,0,0,.7)}
.sf-top .sc{font-size:30px;line-height:1;min-width:20px;text-align:center}
.sf-top .sc.r{color:#f2a03d}.sf-top .sc.w{color:#6aa3f0}
.sf-top .tm{font-size:26px;line-height:1;min-width:58px;text-align:center;padding:3px 8px 1px;background:rgba(12,14,16,.55);border-bottom:2px solid rgba(244,239,228,.5)}
.sf-top .tm.hot{color:#ff5a3c;border-color:#ff5a3c}
.sf-top .pips{display:flex;gap:3px}.sf-top .pips i{width:7px;height:12px;background:currentColor;opacity:.95}.sf-top .pips i.dead{opacity:.22}
.sf-top .side{display:flex;align-items:center;gap:6px}.sf-top .side.r{color:#f2a03d}.sf-top .side.w{color:#6aa3f0}
.sf-radar{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 6px);width:108px;height:108px;border-radius:50%;overflow:hidden;background:rgba(15,17,19,.93);border:1.5px solid rgba(244,239,228,.4)}
.sf-radar svg{position:absolute;left:0;top:0;overflow:visible;transform-origin:0 0}
.sf-radar .me{position:absolute;left:50%;top:50%;width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:11px solid #f4efe4;transform:translate(-50%,-60%)}
.sf-zone{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 118px);width:108px;text-align:center;font-size:11px;font-weight:600;letter-spacing:.12em;text-transform:uppercase;text-shadow:0 1px 2px #000,0 0 6px rgba(0,0,0,.8)}
.sf-feed{position:absolute;right:calc(var(--sr) + 8px);top:calc(var(--st) + 46px);display:flex;flex-direction:column;align-items:flex-end;gap:3px;pointer-events:none}
.sf-feed div{padding:3px 7px;background:rgba(12,14,16,.6);font-size:12px;white-space:nowrap;border-right:2px solid transparent}
.sf-feed .r{color:#f2a03d}.sf-feed .w{color:#6aa3f0}.sf-feed .me{border-right-color:#f4efe4;background:rgba(40,30,20,.78)}
.sf-feed em{font-style:normal;opacity:.85;margin:0 6px;color:#f4efe4;font-size:11px}.sf-feed em svg{vertical-align:-1px;margin-left:3px}
.sf-msg{position:absolute;left:0;right:0;top:29%;padding:12px 7% 11px;text-align:center;pointer-events:none;text-shadow:0 1px 4px rgba(0,0,0,.9);opacity:0;transition:opacity .25s;background:linear-gradient(90deg,rgba(10,11,12,0),rgba(10,11,12,.66) 16%,rgba(10,11,12,.66) 84%,rgba(10,11,12,0))}
.sf-msg.on{opacity:1}
.sf-msg b{display:block;font-size:40px;line-height:1;color:#f4efe4}
.sf-msg b:after{content:"";display:block;width:56px;height:3px;margin:7px auto 0;background:var(--c,rgba(244,239,228,.6))}
.sf-msg span{display:block;margin-top:7px;font-size:14px}
.sf-role{position:absolute;left:calc(var(--sl) + 124px);right:calc(var(--sr) + 8px);top:calc(var(--st) + 46px);padding:5px 9px;background:rgba(12,14,16,.7);font-size:12px;line-height:1.3;text-align:center;pointer-events:none;opacity:0;transition:opacity .3s}
.sf-role.on{opacity:1}
.sf-role i{font-style:normal;font-weight:700}
.sf-cross{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none}
.sf-cross i{position:absolute;background:#f4efe4;box-shadow:0 0 0 1px rgba(0,0,0,.55)}
.sf-cross .u,.sf-cross .d{width:2px;height:8px;left:-1px}.sf-cross .l,.sf-cross .rt{width:8px;height:2px;top:-1px}
.sf-cross .u{bottom:var(--gap)}.sf-cross .d{top:var(--gap)}.sf-cross .l{right:var(--gap)}.sf-cross .rt{left:var(--gap)}
.sf-cross .c{width:2px;height:2px;left:-1px;top:-1px}
.sf-hit{position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;pointer-events:none;opacity:0;-webkit-mask:radial-gradient(circle,transparent 6px,#000 7px);mask:radial-gradient(circle,transparent 6px,#000 7px)}
.sf-hit:before,.sf-hit:after{content:"";position:absolute;left:15.5px;top:0;width:3px;height:34px;background:#fff;box-shadow:0 0 0 1px rgba(0,0,0,.5);transform:rotate(45deg)}
.sf-hit:after{transform:rotate(-45deg)}
.sf-hit.kill:before,.sf-hit.kill:after{background:#ff5a3c}.sf-hit.head:before,.sf-hit.head:after{background:#ffd23d}.sf-hit.kill{width:42px;height:42px;margin:-21px 0 0 -21px}.sf-hit.kill:before,.sf-hit.kill:after{left:19.5px;height:42px}
.sf-hurt{position:absolute;left:50%;top:50%;width:0;height:0;pointer-events:none;opacity:0}
.sf-hurt i{position:absolute;left:-110px;top:-128px;width:220px;height:220px;border-radius:50%;border:6px solid transparent;border-top-color:#ff4a36;box-sizing:border-box;-webkit-mask:linear-gradient(90deg,transparent 22%,#000 40%,#000 60%,transparent 78%);mask:linear-gradient(90deg,transparent 22%,#000 40%,#000 60%,transparent 78%);filter:drop-shadow(0 0 5px rgba(255,50,30,.7))}
.sf-vig{position:absolute;inset:0;pointer-events:none;opacity:0;background:radial-gradient(ellipse at center,rgba(150,14,6,0) 58%,rgba(150,14,6,.42) 84%,rgba(120,8,2,.78) 100%)}
.sf-stat{position:absolute;right:calc(50% + 49px);bottom:calc(var(--eb) + 12px);display:flex;align-items:flex-end;gap:12px;padding:6px 9px 6px;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 12px rgba(0,0,0,.7);pointer-events:none;white-space:nowrap}
.sf-stat .hp{font-size:40px;line-height:.86}.sf-stat .hp.low{color:#ff5a3c}
.sf-stat .ar{font-size:24px;line-height:.9;opacity:.92}
.sf-stat .lab,.sf-ammo .lab{display:block;font-family:"SF Inter",sans-serif;font-size:10px;font-weight:700;letter-spacing:.12em;opacity:.85;margin-bottom:4px}
.sf-stat .bar{display:block;width:64px;height:3px;margin-top:5px;background:rgba(244,239,228,.22)}.sf-stat .bar i{display:block;height:100%;background:var(--team,#f4efe4);transform-origin:0 50%}
.sf-stat .hp.low + .bar i{background:#ff5a3c}
.sf-ammo{position:absolute;left:calc(50% + 49px);bottom:calc(var(--eb) + 12px);padding:6px 9px 6px;text-align:left;text-shadow:0 1px 3px rgba(0,0,0,.95),0 0 12px rgba(0,0,0,.7);pointer-events:auto;white-space:nowrap}
.sf-ammo .am{font-size:40px;line-height:.86}.sf-ammo .am small{font-size:18px;opacity:.72;font-family:inherit}
.sf-ammo .am.low{color:#ff5a3c}
.sf-money{position:absolute;left:calc(var(--sl) + 10px);top:calc(var(--st) + 136px);width:108px;text-align:center;font-size:22px;color:#c4ea96;text-shadow:0 1px 2px #000,0 0 8px rgba(0,0,0,.85)}
.sf-wep{position:absolute;right:calc(var(--sr) + 12px);bottom:calc(var(--eb) + 232px);text-align:right;font-size:11px;letter-spacing:.12em;text-transform:uppercase;opacity:.9;text-shadow:0 1px 3px #000;pointer-events:none}
.sf-btn{position:absolute;display:flex;align-items:center;justify-content:center;border:1.5px solid rgba(244,239,228,.62);background:rgba(14,16,18,.16);text-shadow:0 1px 3px rgba(0,0,0,.9);color:#f4efe4;border-radius:50%;font-size:11px;letter-spacing:.1em;pointer-events:auto}
.sf-btn.on{background:rgba(244,239,228,.3)}
.sf-btn svg{width:50%;height:50%;fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round;filter:drop-shadow(0 1px 2px rgba(0,0,0,.8))}
.sf-fire{right:calc(var(--sr) + 18px);bottom:calc(var(--eb) + 84px);width:86px;height:86px;border-width:2px;border-color:rgba(255,255,255,.92);background:rgba(214,66,44,.2);box-shadow:inset 0 0 0 4px rgba(214,66,44,.34);font-size:15px;letter-spacing:.08em}
.sf-fire.on{background:rgba(240,96,60,.85)}
.sf-jump{right:calc(var(--sr) + 40px);bottom:calc(var(--eb) + 202px);width:46px;height:46px}
.sf-crouch{right:calc(var(--sr) + 127px);bottom:calc(var(--eb) + 90px);width:46px;height:46px}
.sf-reload{right:calc(var(--sr) + 126px);bottom:calc(var(--eb) + 150px);width:46px;height:46px}
.sf-swap{display:none}
.sf-scope{right:calc(var(--sr) + 100px);bottom:calc(var(--eb) + 206px);width:46px;height:46px}.sf-scope.on{background:rgba(244,239,228,.4)}
.sf-use{position:absolute;left:50%;bottom:calc(var(--sb) + 58px);transform:translateX(-50%);min-width:170px;padding:12px 16px 10px;text-align:center;border:2px solid #f4efe4;background:rgba(14,16,18,.6);font-size:20px;pointer-events:auto;overflow:hidden}
.sf-use i{position:absolute;left:0;bottom:0;height:4px;width:100%;background:#f4efe4;transform-origin:0 50%;transform:scaleX(var(--p))}
.sf-buybtn{position:absolute;left:calc(var(--sl) + 34px);top:calc(var(--st) + 166px);width:60px;padding:8px 0 6px;text-align:center;border:1.5px solid #c4ea96;color:#c4ea96;background:rgba(14,16,18,.72);font-size:18px;pointer-events:auto}
.sf-stick{position:absolute;width:112px;height:112px;margin:-56px 0 0 -56px;border-radius:50%;border:1.5px solid rgba(244,239,228,.4);background:rgba(14,16,18,.2);pointer-events:none}
.sf-stick i{position:absolute;left:50%;top:50%;width:46px;height:46px;margin:-23px 0 0 -23px;border-radius:50%;background:rgba(244,239,228,.5)}
.sf-tag{position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;font-size:11px;font-weight:600;text-shadow:0 1px 3px #000;will-change:transform}
.sf-tag span{display:block;transform:translate(-50%,calc(-100% - 8px));padding:2px 6px 1px;background:rgba(12,14,16,.62);border-radius:3px}
.sf-tag span:after{content:"";position:absolute;left:50%;bottom:-7px;margin-left:-4px;border-left:4px solid transparent;border-right:4px solid transparent;border-top:6px solid currentColor}
.sf-panel{position:absolute;left:var(--sl);right:var(--sr);bottom:0;padding:14px 14px calc(var(--sb) + 10px);background:rgba(13,15,17,.93);border-top:2px solid rgba(244,239,228,.4);pointer-events:auto}
.sf-panel h3{margin:0 0 8px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:24px;letter-spacing:.06em;display:flex;justify-content:space-between;align-items:baseline}
.sf-panel h3 span{color:#b7e08a}
.sf-grid{display:grid;grid-template-columns:1fr 1fr;gap:7px}
.sf-item{padding:9px 10px 8px;border:1.5px solid rgba(244,239,228,.3);background:rgba(244,239,228,.06);text-align:left;color:inherit;font:inherit;pointer-events:auto}
.sf-item b{display:block;font-size:19px;line-height:1}.sf-item small{display:block;font-size:10px;opacity:.7;margin-top:3px;letter-spacing:.04em}
.sf-item .p{float:right;color:#b7e08a;font-family:"SF Bebas",sans-serif;font-size:17px}
.sf-item.no{opacity:.5;border-style:dashed}.sf-item.no .p{color:#ff7a5c}.sf-item.own{border-color:#c4ea96}.sf-item.best{grid-column:1/3;border-color:#f4efe4;background:rgba(244,239,228,.14)}
.sf-close{margin-top:9px;width:100%;padding:11px 10px 9px;border:0;background:#f4efe4;color:#16130e;font-family:"SF Bebas",sans-serif;font-size:20px;letter-spacing:.08em;pointer-events:auto}
.sf-menu{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;padding:calc(var(--st) + 58px) 22px calc(var(--sb) + 18px);background:linear-gradient(180deg,rgba(10,10,10,.5) 0,rgba(10,10,10,.28) 22%,rgba(10,10,10,0) 40%,rgba(10,10,10,0) 68%,rgba(10,10,10,.7) 92%);pointer-events:auto}
.sf-menu .hd{margin-bottom:auto}
.sf-menu h1{margin:0;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:min(84px,calc(var(--vh) * .19));line-height:.86;letter-spacing:.02em;text-shadow:0 3px 18px rgba(0,0,0,.6)}
.sf-menu p{margin:10px 0 0;font-size:14px;max-width:250px;line-height:1.35;text-shadow:0 1px 6px #000,0 0 14px rgba(0,0,0,.6)}
.sf-go{padding:15px 0 12px;background:#f4efe4;color:#16130e;font-family:"SF Bebas",sans-serif;font-size:28px;letter-spacing:.1em;text-align:center}
.sf-row{display:flex;gap:8px;margin-top:8px}
.sf-row button{flex:1;padding:11px 0 9px;border:1.5px solid rgba(244,239,228,.55);background:rgba(14,16,18,.5);color:#f4efe4;font-family:"SF Bebas",sans-serif;font-size:17px;letter-spacing:.08em}
.sf-tagline{position:absolute;right:10px;bottom:calc(var(--eb) + 4px);font-size:9px;letter-spacing:.14em;opacity:.35}
.sf.land .sf-menu{padding-top:calc(var(--st) + 10px)}.sf.land .sf-menu h1{font-size:46px}.sf.land .sf-menu h1 br{display:none}.sf.land .sf-menu p{margin:4px 0 8px;max-width:none}.sf.land .sf-tagline{display:none}.sf.land .sf-go{padding:9px 0 7px;font-size:22px}
.sf-end{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:center;padding:calc(var(--st) + 10px) 18px calc(var(--sb) + 10px);background:rgba(10,11,12,.86);pointer-events:auto}
.sf-end h2{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:52px;line-height:.9}
.sf-end .why{font-size:14px;margin-bottom:14px;opacity:.85}
.sf-team{margin-bottom:10px;border-left:3px solid currentColor;padding-left:10px}
.sf-team h4{margin:0 0 4px;font-family:"SF Bebas",sans-serif;font-weight:400;font-size:20px;letter-spacing:.06em;display:flex;justify-content:space-between}
.sf-team .pl{display:flex;justify-content:space-between;font-size:13px;color:#f4efe4;padding:3px 0}
.sf-team .pl i{font-style:normal;opacity:.6;font-size:11px;margin-left:6px}
.sf-team .pl.you{font-weight:700}.sf-team .hd{display:flex;justify-content:space-between;font-size:10px;letter-spacing:.14em;opacity:.6;color:#f4efe4;padding-bottom:2px}
.sf-board{margin:6px 0 12px;font-size:12px;opacity:.9}
.sf-board div{display:flex;justify-content:space-between;padding:2px 0}
.sf-spec{position:absolute;left:50%;bottom:calc(var(--sb) + 70px);transform:translateX(-50%);padding:6px 12px;background:rgba(12,14,16,.65);font-size:12px;letter-spacing:.08em;pointer-events:none;white-space:nowrap}
.sf-scopev{position:absolute;inset:0;pointer-events:none;background:radial-gradient(circle closest-side at center,rgba(0,0,0,0) 0,rgba(0,0,0,0) 66%,rgba(0,0,0,.16) 80%,rgba(0,0,0,.6) 88%,#000 91.5%)}
.sf-scopev:before{content:"";position:absolute;left:50%;top:50%;width:92%;aspect-ratio:1;transform:translate(-50%,-50%);border-radius:50%;--k:rgba(8,8,8,.92);
background:linear-gradient(var(--k),var(--k)) left center/46.5% 1.5px no-repeat,linear-gradient(var(--k),var(--k)) right center/46.5% 1.5px no-repeat,linear-gradient(var(--k),var(--k)) center top/1.5px 46.5% no-repeat,linear-gradient(var(--k),var(--k)) center bottom/1.5px 46.5% no-repeat,
linear-gradient(var(--k),var(--k)) left center/30% 5px no-repeat,linear-gradient(var(--k),var(--k)) right center/30% 5px no-repeat,linear-gradient(var(--k),var(--k)) center bottom/5px 30% no-repeat,radial-gradient(circle,var(--k) 1.2px,transparent 1.8px) center/8px 8px no-repeat}
.sf.land .sf-scopev:before{width:auto;height:92%}
.sf-hint{position:absolute;left:50%;top:60%;transform:translateX(-50%);padding:7px 12px;background:rgba(12,14,16,.78);border-left:3px solid #f4efe4;font-size:13px;pointer-events:none;white-space:nowrap;opacity:0;transition:opacity .3s}
.sf-hint.on{opacity:1}
.sf-set .sf-item{display:flex;justify-content:space-between;align-items:center}
.sf-way{position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;color:#fff;will-change:transform;transition:opacity .15s}
.sf-way i{display:block;width:11px;height:11px;margin:0 auto 4px;border:2px solid #fff;background:rgba(12,14,16,.75);box-shadow:0 0 0 1px rgba(0,0,0,.6);transform:rotate(45deg)}.sf-way.edge i{width:0;height:0;border:7px solid transparent;border-bottom:12px solid #fff;border-top:0;background:none;box-shadow:none;transform:rotate(var(--a))}
.sf-way span{display:block;font-size:11px;font-weight:700;letter-spacing:.06em;padding:2px 6px 1px;background:rgba(12,14,16,.72);border-radius:3px}
.sf-way.dim{opacity:.55}.sf-way.faint{opacity:.3}
.sf-stickhint{position:absolute;left:calc(var(--sl) + 16%);bottom:calc(var(--eb) + 150px);width:96px;height:96px;margin-left:-48px;border-radius:50%;border:1.5px dashed rgba(244,239,228,.45);pointer-events:none;transition:opacity .4s}
.sf-stickhint:after{content:"";position:absolute;left:50%;top:50%;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(244,239,228,.22)}
.sf-side{display:block;font-family:"SF Inter",sans-serif;font-size:10px;font-weight:700;letter-spacing:.14em;color:var(--team,#f4efe4);margin-bottom:3px}
.sf-hud.buying .sf-cross,.sf-hud.buying .sf-stat,.sf-hud.buying .sf-ammo,.sf-hud.buying .sf-way,.sf-hud.buying .sf-money,.sf-hud.buying .sf-buybtn,.sf-hud.buying .sf-hint,.sf-hud.buying .sf-tag,.sf-hud.buying .sf-stickhint{display:none}
.sf-hud.scoped .sf-radar,.sf-hud.scoped .sf-zone,.sf-hud.scoped .sf-money,.sf-hud.scoped .sf-buybtn,.sf-hud.scoped .sf-role,.sf-hud.scoped .sf-way,.sf-hud.scoped .sf-tag{display:none}
.sf-hud.scoped .sf-jump,.sf-hud.scoped .sf-crouch,.sf-hud.scoped .sf-reload{opacity:.4}
.sf-hud.spec .sf-cross,.sf-hud.spec .sf-stat,.sf-hud.spec .sf-ammo,.sf-hud.spec .sf-btn{display:none}
.sf-board b{font-size:15px;letter-spacing:.08em;display:block;margin-bottom:3px;opacity:.75}
.sf-board .me{color:#fff;font-weight:700}
`;
    const ICON = {
      jump: '<svg viewBox="0 0 24 24"><path d="M5 21h14M12 16V3M6.5 8.5L12 3l5.5 5.5"/></svg>',
      crouch: '<svg viewBox="0 0 24 24"><path d="M5 21h14M12 3v13M6.5 10.5L12 16l5.5-5.5"/></svg>',
      reload: '<svg viewBox="0 0 24 24"><path d="M19 12a7 7 0 1 1-2.2-5.1M19 4v4h-4"/></svg>',
      swap: '<svg viewBox="0 0 24 24"><path d="M4 8h14l-3-3M20 16H6l3 3"/></svg>',
      scope: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7"/><path d="M12 2v6M12 16v6M2 12h6M16 12h6"/></svg>',
    };
    const ui = ctx.createRoot({ layer: "overlay", touchAction: "none" });
    ui.className = "sf";
    ui.innerHTML = `<style>${HUD_CSS}</style>
<div data-hud class="sf-hud" hidden>
  <div class="sf-vig" data-vig></div>
  <div class="sf-scopev" data-scopev hidden></div>
  <div class="sf-top"><div class="side" data-sidel><span class="pips" data-pl></span><span class="sc n" data-sl>0</span></div><div class="tm n" data-tm>0:00</div><div class="side" data-sider><span class="sc n" data-sr>0</span><span class="pips" data-pr></span></div></div>
  <div class="sf-radar"><svg data-rsvg></svg><div class="me"></div></div>
  <div class="sf-zone" data-zone></div>
  <div class="sf-money n" data-money></div>
  <div class="sf-feed" data-feed></div>
  <div class="sf-role" data-role></div>
  <div class="sf-msg" data-msg><b></b><span></span></div>
  <div class="sf-hint" data-hint></div>
  <div class="sf-cross" data-cross><i class="u"></i><i class="d"></i><i class="l"></i><i class="rt"></i><i class="c"></i></div>
  <div class="sf-hit" data-hit></div>
  <div class="sf-hurt" data-hurt><i></i></div>
  <div class="sf-tag" data-tag hidden><span></span></div>
  <div class="sf-way" data-way hidden><i></i><span></span></div>
  <div class="sf-stat" data-stat><div class="col" data-arcol hidden><span class="lab">VEST</span><span class="ar n" data-ar>0</span></div><div class="col"><span class="sf-side" data-side>RAIDER</span><span class="hp n" data-hp>100</span><span class="bar"><i data-hpbar></i></span></div></div>
  <div class="sf-ammo" data-ammo data-b="swap"><span class="lab"><span data-wname>SIDEARM</span> <span data-swapi hidden>&#8644;</span></span><span class="am n" data-am>13<small> / 39</small></span></div>
  <div class="sf-spec" data-spec hidden></div>
  <div data-pad>
    <div class="sf-stickhint" data-stickhint></div>
    <div class="sf-stick" data-stick hidden><i></i></div>
    <div class="sf-btn sf-fire n" data-b="fire">FIRE</div>
    <div class="sf-btn sf-jump" data-b="jump">${ICON.jump}</div>
    <div class="sf-btn sf-crouch" data-b="crouch">${ICON.crouch}</div>
    <div class="sf-btn sf-reload" data-b="reload">${ICON.reload}</div>
    <div class="sf-btn sf-scope" data-b="scope" hidden>${ICON.scope}</div>
    <div class="sf-use n" data-b="use" hidden><span data-uset>HOLD TO PLANT</span><i></i></div>
    <div class="sf-buybtn n" data-b="buy" hidden>BUY</div>
  </div>
  <div class="sf-panel" data-buy hidden></div>
</div>
<div class="sf-end" data-end hidden></div>
<div class="sf-menu" data-menu>
  <div class="hd"><h1>SHORT<br> FUSE</h1>
  <p>Two against two. Raiders plant the charge at the dye yard. Wardens stop them, or cut it in time.</p></div>
  <div class="sf-go" data-b="play">PLAY</div>
  <div class="sf-row"><button data-b="together" hidden>PLAY TOGETHER</button><button data-b="settings">SETTINGS</button></div>

</div>
<div class="sf-panel sf-set" data-set hidden></div>`;
    const $ = (sel) => ui.querySelector(sel);
    const el = {
      hud: $("[data-hud]"), menu: $("[data-menu]"), end: $("[data-end]"), buy: $("[data-buy]"), set: $("[data-set]"), pad: $("[data-pad]"),
      sl: $("[data-sl]"), sr: $("[data-sr]"), sidel: $("[data-sidel]"), sider: $("[data-sider]"), pl: $("[data-pl]"), pr: $("[data-pr]"), tm: $("[data-tm]"),
      rsvg: $("[data-rsvg]"), zone: $("[data-zone]"), money: $("[data-money]"), feed: $("[data-feed]"), role: $("[data-role]"), msg: $("[data-msg]"), hint: $("[data-hint]"),
      cross: $("[data-cross]"), hit: $("[data-hit]"), hurt: $("[data-hurt]"), vig: $("[data-vig]"), tag: $("[data-tag]"), hp: $("[data-hp]"), ar: $("[data-ar]"), am: $("[data-am]"), wname: $("[data-wname]"),
      spec: $("[data-spec]"), stick: $("[data-stick]"), fire: $('[data-b="fire"]'), use: $('[data-b="use"]'), uset: $("[data-uset]"), buybtn: $('[data-b="buy"]'), scope: $('[data-b="scope"]'), scopev: $("[data-scopev]"),
      together: $('[data-b="together"]'), stat: $("[data-stat]"), ammo: $("[data-ammo]"), hpbar: $("[data-hpbar]"), way: $("[data-way]"), arcol: $("[data-arcol]"), side: $("[data-side]"), swapi: $("[data-swapi]"), stickhint: $("[data-stickhint]"),
    };
    const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

    // Safe areas into CSS variables (with the fallbacks an older app needs).
    function layoutUi() {
      const a = ctx.contentSafeArea ?? ctx.safeArea ?? { top: 0, right: 0, bottom: 120, left: 0 };
      const s = ctx.safeArea ?? a;
      ui.style.setProperty("--st", a.top + "px"); ui.style.setProperty("--sb", a.bottom + "px"); ui.style.setProperty("--vh", Math.max(1, ctx.height) + "px"); ui.classList.toggle("land", ctx.width > ctx.height);
      ui.style.setProperty("--sl", a.left + "px"); ui.style.setProperty("--sr", a.right + "px");
      // The bottom corners beside the logo are free, but the strip the phone uses for its home swipe is not.
      ui.style.setProperty("--eb", Math.max(s.bottom, ctx.contentSafeArea ? 0 : a.bottom) + "px");
    }
    bus.on("resize", layoutUi);

    // The radar: the map's walls as an SVG that turns around the player.
    const RADAR_S = 2.3;
    (function buildRadar() {
      let s = "";
      for (const c of BOXES) { if (c.y1 - c.y0 < 0.9 || c.y0 > 2 || c.clipOnly) continue; const tall = c.y1 > 4.2; s += `<rect x="${(c.x0 * RADAR_S).toFixed(1)}" y="${(c.z0 * RADAR_S).toFixed(1)}" width="${((c.x1 - c.x0) * RADAR_S).toFixed(1)}" height="${((c.z1 - c.z0) * RADAR_S).toFixed(1)}" fill="${tall ? "#d9d2c0" : c.y1 > 2.5 ? "#8f8672" : "#6d675a"}" opacity="${tall ? 0.85 : 0.7}"/>`; }
      const st = MAP.site;
      s += `<rect x="${st.x0 * RADAR_S}" y="${st.z0 * RADAR_S}" width="${(st.x1 - st.x0) * RADAR_S}" height="${(st.z1 - st.z0) * RADAR_S}" fill="#f2a03d" opacity=".28"/>`;
      s += `<g data-dots></g>`;
      el.rsvg.innerHTML = s;
    })();
    const rdots = el.rsvg.querySelector("[data-dots]");

    /* ---- messages ---- */
    let msgT = 0, hintT = 0, roleT = 0, hitT = 0, hurtT = 0, hurtYaw = 0, stickUse = 0;
    function banner(title, sub, sec) { el.msg.firstElementChild.textContent = title; el.msg.lastElementChild.textContent = sub || ""; el.msg.classList.add("on"); msgT = sec || 2.6; }
    function hint(text, sec) { el.hint.textContent = text; el.hint.classList.add("on"); hintT = sec || 3.5; }
    function feed(html, mine) { const d = document.createElement("div"); d.innerHTML = html; if (mine) d.className = "me"; el.feed.appendChild(d); while (el.feed.children.length > 3) el.feed.firstElementChild.remove(); d._t = 5.5; el.role.classList.remove("on"); roleT = 0; }
    const HS_ICON = '<svg viewBox="0 0 10 10" width="10" height="10"><circle cx="5" cy="5" r="3.1" fill="none" stroke="#ffd9a0" stroke-width="1.2"/><path d="M5 0v3M5 7v3M0 5h3M7 5h3" stroke="#ffd9a0" stroke-width="1.2"/></svg>';
    const nameHtml = (e) => `<span class="${e.team === TEAM_R ? "r" : "w"}">${esc(e.name)}${e.bot ? " <small>BOT</small>" : ""}</span>`;

    /* ---- screens ---- */
    const view2 = { screen: "menu", buy: false, set: false };
    function showScreen(name) {
      view2.screen = name;
      el.menu.hidden = name !== "menu"; el.hud.hidden = name === "menu"; if (name !== "end") el.end.hidden = true;
    }
    function openBuy(on) {
      const e = meEnt();
      view2.buy = !!on && !!e && e.alive;
      el.buy.hidden = !view2.buy; el.pad.hidden = view2.buy; el.hud.classList.toggle("buying", view2.buy);
      if (view2.buy) renderBuy();
    }
    function bestBuy(e) {
      const rifle = e.team === TEAM_R ? "kestrel" : "halberd", out = [];
      let m = e.money;
      const add = (id, price) => { if (m >= price) { out.push(id); m -= price; return true; } return false; };
      if (!e.prim) { if (!add(rifle, WEAPONS[rifle].price)) { if (m >= 1900) add("wasp", WEAPONS.wasp.price); } }
      if (e.armor < 100) { if (!add("helmet", GEAR.helmet.price)) add("vest", GEAR.vest.price); } else if (!e.helmet) add("helmet", GEAR.helmet.price - GEAR.vest.price);
      if (e.team === TEAM_W && !e.kit && out.length && m >= 400) add("kit", 400);
      return { items: out, cost: e.money - m };
    }
    function renderBuy() {
      const e = meEnt(); if (!e) return;
      const item = (id, name, sub, price, ok, own) => `<button class="sf-item${ok ? "" : " no"}${own ? " own" : ""}" data-b="item" data-i="${id}"><span class="p">${own ? "OWNED" : "$" + price}</span><b>${name}</b><small>${sub}</small></button>`;
      const best = bestBuy(e);
      let h = `<h3>BUY <span>$${e.money}</span></h3><div class="sf-grid">`;
      if (best.items.length) h += `<button class="sf-item best" data-b="best"><span class="p">$${best.cost}</span><b>QUICK BUY</b><small>${best.items.map(i => (WEAPONS[i] || GEAR[i]).name).join(" + ")}</small></button>`;
      const rifle = e.team === TEAM_R ? "kestrel" : "halberd";
      const w = (id, sub) => item(id, WEAPONS[id].name.toUpperCase(), sub, WEAPONS[id].price, e.money >= WEAPONS[id].price, e.prim === id || e.sec === id);
      h += w(rifle, e.team === TEAM_R ? "Rifle. One shot to the head." : "Rifle. Steady and quick.") + w("wasp", "SMG. Good on the move.") + w("longbow", "Bolt rifle. One hit.") + w("hammer", "Heavy pistol.");
      h += item("vest", "VEST", "Body armour.", GEAR.vest.price, e.money >= GEAR.vest.price, e.armor >= 100);
      h += item("helmet", "VEST + HELMET", "Head too.", e.armor >= 100 ? 350 : 1000, e.money >= (e.armor >= 100 ? 350 : 1000), e.armor >= 100 && e.helmet);
      if (e.team === TEAM_W) h += item("kit", "DEFUSE KIT", "Cut it in half the time.", 400, e.money >= 400, e.kit);
      h += `</div><button class="sf-close" data-b="closebuy" data-ready>READY</button>`;
      el.buy.innerHTML = h;
    }
    function renderSettings() {
      const row = (k, name, val) => `<button class="sf-item" data-b="set" data-i="${k}"><b>${name}</b><span class="p">${val}</span></button>`;
      el.set.innerHTML = `<h3>SETTINGS</h3><div class="sf-grid">${row("sens", "AIM SPEED", settings.sens.toFixed(1) + "x")}${row("sound", "SOUND", settings.sound ? "ON" : "OFF")}${row("haptics", "BUZZ", settings.haptics ? "ON" : "OFF")}${row("autoFire", "AUTO FIRE", settings.autoFire ? "ON" : "OFF")}</div><button class="sf-close" data-b="closeset">DONE</button><div style="margin-top:8px;font-size:9px;letter-spacing:.14em;opacity:.4;text-align:right">${BUILD_TAG}</div>`;
    }
    function renderEnd() {
      const o = G.over; if (!o) return;
      const myPair = mySlot >= 0 ? ents[mySlot].pair : -1, won = o.pair === myPair;
      const winTeam = teamOfPair(o.pair);
      const me = mySlot >= 0 ? ents[mySlot] : null, pts = me ? me.k * 100 + o.sc[me.pair] * 150 + (won ? 500 : 0) : 0;
      let h = `<h2 style="border-bottom:3px solid ${TEAM_HEX[winTeam]};padding-bottom:6px;margin-bottom:8px;display:inline-block;align-self:flex-start">${myPair < 0 ? TEAM_NAME[winTeam].toUpperCase() + " WIN" : won ? "VICTORY" : "DEFEAT"}</h2><div class="why">${TEAM_NAME[winTeam]} take the match ${Math.max(o.sc[0], o.sc[1])} to ${Math.min(o.sc[0], o.sc[1])}.</div>`;
      for (const pair of [o.pair, 1 - o.pair]) {
        const team = teamOfPair(pair);
        h += `<div class="sf-team" style="color:${TEAM_HEX[team]}"><h4><span>${TEAM_NAME[team].toUpperCase()}</span><span>${o.sc[pair]} ROUND${o.sc[pair] === 1 ? "" : "S"}</span></h4><div class="hd"><span>PLAYER</span><span>KILLS / DEATHS</span></div>`;
        for (const e of ents) if (e.pair === pair) h += `<div class="pl${e.slot === mySlot ? " you" : ""}"><span>${esc(e.name)}${e.slot === mySlot && e.name !== "You" ? "<i>YOU</i>" : ""}${e.bot ? "<i>BOT</i>" : ""}</span><span>${e.k} / ${e.d}</span></div>`;
        h += `</div>`;
      }
      if (me) h += `<div class="sf-board"><b class="n">YOUR MATCH SCORE &nbsp;${pts}</b><div style="opacity:.7"><span>${me.k} kill${me.k === 1 ? "" : "s"} &times; 100 &nbsp;+&nbsp; ${o.sc[me.pair]} round${o.sc[me.pair] === 1 ? "" : "s"} &times; 150${won ? " &nbsp;+&nbsp; 500 for the win" : ""}</span></div></div>`;
      h += `<div class="sf-board" data-board></div><div class="sf-go" data-b="again">${net.live ? "NEXT MATCH SOON" : "PLAY AGAIN"}</div>`;
      el.end.innerHTML = h; el.end.hidden = false;
    }

    /* ---- controls ---- */
    const ptr = { stick: -1, sx: 0, sy: 0, look: -1, lx: 0, ly: 0, fire: -1, use: -1, btn: new Map() };
    const STICK_R = 52;
    function press(name, down, ev) {
      const e = meEnt();
      if (name === "play") { if (down) startFromMenu(); return; }
      if (name === "settings") { if (down) { view2.set = true; renderSettings(); el.set.hidden = false; } return; }
      if (name === "closeset") { if (down) { view2.set = false; el.set.hidden = true; saveSettings(); } return; }
      if (name === "set") { if (down) { const k = ev.target.closest("[data-i]").dataset.i; if (k === "sens") settings.sens = settings.sens >= 1.95 ? 0.5 : Math.round((settings.sens + 0.25) * 100) / 100; else settings[k] = !settings[k]; renderSettings(); bus.emit("settings"); } return; }
      if (name === "together") { if (down) openLobby(); return; }
      if (name === "again") { if (down && !net.live) { el.end.hidden = true; showScreen("play"); startLocalMatch(); } return; }
      if (name === "buy") { if (down) openBuy(true); return; }
      if (name === "closebuy") { if (down) openBuy(false); return; }
      if (name === "item") { if (down) { request("buyreq", { i: ev.target.closest("[data-i]").dataset.i }); } return; }
      if (name === "best") { if (down && e) { for (const i of bestBuy(e).items) request("buyreq", { i }); } return; }
      if (name === "fire") { input.fire = down; if (down) input.fireTap = true; el.fire.classList.toggle("on", down); return; }
      if (name === "jump") { if (down) input.jump = true; return; }
      if (name === "crouch") { if (down) input.crouchTap = true; return; }
      if (name === "reload") { if (down) input.reload = true; return; }
      if (name === "swap") { if (down) input.swap = true; return; }
      if (name === "scope") { if (down) input.scopeTap = true; return; }
      if (name === "use") { input.use = down; return; }
    }
    ctx.listen(ui, "pointerdown", (ev) => {
      const b = ev.target.closest ? ev.target.closest("[data-b]") : null;
      try { ui.setPointerCapture(ev.pointerId); } catch (e) { /* synthetic pointers have nothing to capture */ }
      bus.emit("gesture");
      if (!ptr.told) { ptr.told = true; try { ctx.platform.interact(); } catch (e) { /* older hosts */ } }
      if (b) {
        const name = b.dataset.b;
        ptr.btn.set(ev.pointerId, name);
        if (name === "fire") { ptr.look = ev.pointerId; ptr.lx = ev.clientX; ptr.ly = ev.clientY; }
        press(name, true, ev);
        ev.preventDefault(); return;
      }
      if (view2.screen === "menu" && !view2.set) { startFromMenu(); return; }
      if (view2.screen !== "play" || view2.buy || view2.set) { if (view2.buy && !ev.target.closest(".sf-panel")) openBuy(false); return; }
      const r = ui.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
      if (x < r.width * 0.46 && y > r.height * 0.3 && ptr.stick < 0) {
        ptr.stick = ev.pointerId; ptr.sx = x; ptr.sy = y;
        el.stick.hidden = false; el.stick.style.left = x + "px"; el.stick.style.top = y + "px"; el.stick.firstElementChild.style.transform = "translate(0px,0px)";
      } else if (ptr.look < 0) { ptr.look = ev.pointerId; ptr.lx = ev.clientX; ptr.ly = ev.clientY; }
      ev.preventDefault();
    });
    ctx.listen(ui, "pointermove", (ev) => {
      if (ev.pointerId === ptr.stick) {
        const r = ui.getBoundingClientRect(); let dx = ev.clientX - r.left - ptr.sx, dy = ev.clientY - r.top - ptr.sy; const d = Math.hypot(dx, dy);
        if (d > STICK_R) { dx *= STICK_R / d; dy *= STICK_R / d; }
        input.mx = dx / STICK_R; input.mz = -dy / STICK_R;
        el.stick.firstElementChild.style.transform = `translate(${dx.toFixed(1)}px,${dy.toFixed(1)}px)`;
      } else if (ev.pointerId === ptr.look) {
        input.lookX += ev.clientX - ptr.lx; input.lookY += ev.clientY - ptr.ly; ptr.lx = ev.clientX; ptr.ly = ev.clientY;
      }
    });
    const lift = (ev) => {
      const name = ptr.btn.get(ev.pointerId);
      if (name) { ptr.btn.delete(ev.pointerId); press(name, false, ev); }
      if (ev.pointerId === ptr.stick) { ptr.stick = -1; input.mx = 0; input.mz = 0; el.stick.hidden = true; }
      if (ev.pointerId === ptr.look) ptr.look = -1;
    };
    ctx.listen(ui, "pointerup", lift);
    ctx.listen(ui, "pointercancel", lift);
    // Keys, for the web player and for tests.
    const keys = {};
    const keyMove = () => { if (ptr.stick >= 0) return; input.mx = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0); input.mz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0); if (keys.ShiftLeft) { input.mx *= 0.5; input.mz *= 0.5; } };
    ctx.listen(window, "keydown", (ev) => {
      if (keys[ev.code]) return; keys[ev.code] = true; keyMove();
      if (ev.code === "Space") input.jump = true; else if (ev.code === "KeyC" || ev.code === "ControlLeft") input.crouchTap = true; else if (ev.code === "KeyR") input.reload = true;
      else if (ev.code === "KeyQ") input.swap = true; else if (ev.code === "KeyE") input.use = true; else if (ev.code === "KeyB") openBuy(!view2.buy); else if (ev.code === "KeyF") { input.fire = true; input.fireTap = true; } else if (ev.code === "KeyZ") input.scopeTap = true;
      else if (ev.code === "Enter" && view2.screen === "menu") startFromMenu();
    });
    ctx.listen(window, "keyup", (ev) => { keys[ev.code] = false; keyMove(); if (ev.code === "KeyE") input.use = false; if (ev.code === "KeyF") input.fire = false; });

    /* ---- what the game tells the HUD ---- */
    const WHY = (d) => d.why === "elim" ? "All " + TEAM_NAME[1 - d.win] + " down" : d.why === "time" ? "Time ran out" : d.why === "boom" ? "The charge went off" : "The charge was cut";
    bus.on("round", () => {
      el.feed.innerHTML = ""; el.end.hidden = true;
      const e = meEnt();
      banner("ROUND " + G.round, G.round === RULES.swapAfter + 1 ? "Sides swapped" : G.round === RULES.swapAfter * 2 + 1 ? "Decider" : "", 2.2);
      if (e) {
        el.role.innerHTML = e.team === TEAM_R
          ? `<i style="color:${TEAM_HEX[0]}">You are a Raider.</i> ${G.bomb.c === e.slot ? "You carry the charge: plant it in the yard." : "Get the charge to the yard."}`
          : `<i style="color:${TEAM_HEX[1]}">You are a Warden.</i> Hold the yard. Cut the charge if they plant it.`;
        el.role.classList.add("on"); roleT = 5;
        if (view2.screen === "play" && e.money >= 650) openBuy(true);
      }
    });
    bus.on("live", () => { openBuy(false); });
    bus.on("kill", (d) => {
      const v = ents[d.v], k = d.by >= 0 ? ents[d.by] : null;
      feed((k ? nameHtml(k) : "The charge") + `<em>${d.w >= 0 ? WEAPONS[WEAPON_IDS[d.w]].name : "blast"}${d.hs ? HS_ICON : ""}</em>` + nameHtml(v), d.by === mySlot || d.v === mySlot);
      if (d.by === mySlot) { el.hit.className = "sf-hit kill"; hitT = 0.5; haptic("medium"); }
      if (d.v === mySlot) { openBuy(false); haptic("heavy"); }
    });
    // The weapon is felt as well as heard: single shots and the first round of a burst, never every round of a spray.
    bus.on("shot", (e, sh) => { if (e.slot === mySlot && (!sh.w.auto || e.shotIdx <= 1)) haptic(sh.w.id === "longbow" || sh.w.id === "hammer" ? "medium" : "light"); });
    bus.on("hitmark", (e, v, zone) => { if (e.slot === mySlot) { el.hit.className = zone === ZONE_HEAD ? "sf-hit head" : "sf-hit"; hitT = 0.26; haptic("light"); } });
    bus.on("dmg", (d) => {
      if (d.v !== mySlot) return;
      hurtT = 1.2; const a = d.by >= 0 ? ents[d.by] : null, m = meEnt();
      hurtYaw = a && m ? Math.atan2(-(a.x - m.x), -(a.z - m.z)) : 1e9;
      haptic("medium");
    });
    bus.on("bomb", (d, was) => {
      if (d.st === "planted") { banner("CHARGE PLANTED", ents[mySlot >= 0 ? mySlot : 0].team === TEAM_W ? "Get to the yard and cut it" : "Keep them off it", 2.6); haptic("medium"); }
      else if (d.st === "exploded") haptic("heavy");
      else if (d.st === "defused") haptic("success");
      else if (d.st === "dropped" && was === "carried") hint("The charge is on the ground", 3);
      else if (d.st === "carried" && d.c === mySlot && was !== "none") hint("You have the charge", 2.5);
    });
    bus.on("end", (d) => {
      openBuy(false);
      const mine = mySlot >= 0 && ents[mySlot].team === d.win;
      banner(TEAM_NAME[d.win].toUpperCase() + " WIN", WHY(d) + (d.mvp >= 0 ? " · MVP " + ents[d.mvp].name : ""), 4);
      hintT = 0; el.hint.classList.remove("on"); roleT = 0; el.role.classList.remove("on");
      el.msg.style.setProperty("--c", TEAM_HEX[d.win]);
      haptic(mine ? "success" : "warning");
    });
    bus.on("over", () => { renderEnd(); showScreen("end"); el.hud.hidden = true; bus.emit("matchover"); });
    // The board under the result: the three best match scores, and where this player stands.
    function renderBoard(rows, mine, err) {
      const box = el.end.querySelector("[data-board]"); if (!box) return;
      if (err) { box.innerHTML = ""; return; }
      let h = "<b class=\"n\">BEST MATCH SCORES</b>";
      (rows || []).slice(0, 3).forEach((r, i) => { h += `<div class="${r.isViewer ? "me" : ""}"><span>${i + 1}. ${esc(r.name || r.username || "Player")}</span><span>${r.value}</span></div>`; });
      if (mine && mine.rank > 3) h += (mine.rank > 4 ? `<div style="opacity:.5"><span>&#8942;</span></div>` : "") + `<div class="me"><span>${mine.rank}. You</span><span>${mine.value}</span></div>`;
      box.innerHTML = rows && rows.length ? h : "";
    }
    bus.on("nobuy", (d) => { if (d.s === mySlot) hint(d.why === "money" ? "Not enough money" : d.why === "time" ? "Buy time is over" : d.why === "have" ? "You already have that" : "Not for your side", 1.8); });
    bus.on("buy", (d) => { if (d.s === mySlot && view2.buy) renderBuy(); });

    /* ---- every frame ---- */
    const last = {};
    const setText = (node, key, v) => { if (last[key] !== v) { last[key] = v; node.textContent = v; } };
    const _v = V3();
    function updateHud(dt) {
      if (view2.screen === "menu") return;
      const e = ents[camSlot] || null, me = meEnt(), t = now();
      // Scores sit on the side each team is on: Raiders left, Wardens right.
      const pairR = G.sideA === TEAM_R ? 0 : 1;
      setText(el.sl, "sl", G.score[pairR]); setText(el.sr, "sr", G.score[1 - pairR]);
      const pips = (team) => ents.filter(o => o.team === team).map(o => `<i class="${o.alive ? "" : "dead"}"></i>`).join("");
      const pk = ents.map(o => (o.alive ? 1 : 0) + "" + o.team).join("");
      if (last.pk !== pk) { last.pk = pk; el.pl.innerHTML = pips(TEAM_R); el.pr.innerHTML = pips(TEAM_W); el.sidel.className = "side r"; el.sider.className = "side w"; el.sl.className = "sc n r"; el.sr.className = "sc n w"; }
      let left = Math.max(0, G.phaseEnd - t);
      if (G.phase === "end" || G.phase === "over" || G.phase === "idle") left = 0;
      const tm = Math.floor(left / 60) + ":" + String(Math.floor(left % 60)).padStart(2, "0");
      setText(el.tm, "tm", G.phase === "freeze" ? "0:" + String(Math.ceil(left)).padStart(2, "0") : tm);
      const hot = G.phase === "planted" || (G.phase === "live" && left < 10);
      if (last.hot !== hot) { last.hot = hot; el.tm.classList.toggle("hot", hot); }
      // Timers on things that fade.
      if (msgT > 0) { msgT -= dt; if (msgT <= 0) { el.msg.classList.remove("on"); el.msg.style.removeProperty("--c"); } }
      if (hintT > 0) { hintT -= dt; if (hintT <= 0) el.hint.classList.remove("on"); }
      if (roleT > 0) { roleT -= dt; if (roleT <= 0) el.role.classList.remove("on"); }
      for (const d of [...el.feed.children]) { d._t -= dt; if (d._t <= 0) d.remove(); }
      if (hitT > 0) { hitT -= dt; el.hit.style.opacity = clamp01(hitT / 0.2); } else if (last.hitOn !== 0) { last.hitOn = 0; el.hit.style.opacity = 0; }
      if (hitT > 0) last.hitOn = 1;
      if (hurtT > 0) {
        hurtT -= dt; el.vig.style.opacity = clamp01(hurtT / 0.9) * 0.5;
        if (hurtYaw < 1e8 && me) { el.hurt.style.opacity = clamp01(hurtT / 0.9); el.hurt.style.transform = `rotate(${(-angDiff(me.yaw, hurtYaw) / DEG).toFixed(1)}deg)`; }
      } else if (last.hurtOn !== 0) { last.hurtOn = 0; el.vig.style.opacity = 0; el.hurt.style.opacity = 0; }
      if (hurtT > 0) last.hurtOn = 1;
      const alive = !!e && e.alive;
      if (last.alive !== alive) { last.alive = alive; el.cross.hidden = !alive; el.stat.hidden = !alive; el.ammo.hidden = !alive; }
      // Which side am I on: the colour under the health number and the word above it say so all round long.
      const myTeam = me ? me.team : e ? e.team : 0;
      if (last.team !== myTeam) { last.team = myTeam; ui.style.setProperty("--team", TEAM_HEX[myTeam]); el.side.textContent = TEAM_ONE[myTeam].toUpperCase(); }
      // The move thumb's place is drawn until it has been used for a while.
      if (ptr.stick >= 0 && !(settings.seenHints & 16)) { stickUse += dt; if (stickUse > 4) { settings.seenHints |= 16; saveSettings(); } }
      const showStick = !(settings.seenHints & 16) && ptr.stick < 0 && !!me && me.alive && canAct();
      if (last.stickH !== showStick) { last.stickH = showStick; el.stickhint.style.opacity = showStick ? "1" : "0"; }
      if (view2.buy && G.phase === "freeze") { const txt = "READY · 0:" + String(Math.ceil(Math.max(0, G.phaseEnd - t))).padStart(2, "0"); if (last.rdy !== txt) { last.rdy = txt; const b = el.buy.querySelector("[data-ready]"); if (b) b.textContent = txt; } }
      el.pad.style.visibility = me && me.alive && !view2.buy ? "visible" : "hidden";
      if (e && alive) {
        const w = curWeapon(e), a = e.ammo[e.cur] || [0, 0];
        if (last.hpv !== e.hp) { last.hpv = e.hp; el.hpbar.style.transform = "scaleX(" + clamp01(e.hp / 100).toFixed(2) + ")"; }
        setText(el.hp, "hp", e.hp); if (last.low !== (e.hp <= 30)) { last.low = e.hp <= 30; el.hp.classList.toggle("low", last.low); }
        const amLow = a[0] <= w.mag * 0.25; if (last.amLow !== amLow) { last.amLow = amLow; el.am.classList.toggle("low", amLow); }
        setText(el.ar, "ar", e.armor + (e.helmet ? "+" : "")); if (last.arOn !== (e.armor > 0)) { last.arOn = e.armor > 0; el.arcol.hidden = !last.arOn; }
        const two = !!e.prim; if (last.two !== two) { last.two = two; el.swapi.hidden = !two; }
        const am = a[0] + " / " + a[1]; if (last.am !== am) { last.am = am; el.am.innerHTML = a[0] + "<small> / " + a[1] + "</small>"; }
        setText(el.wname, "wn", e.reloadT > 0 ? "RELOADING" : w.name.toUpperCase());
        const gap = e.scoped ? 0 : 4 + inaccuracy(e) * DEG / (camera.fov * DEG) * view.h * 1.0;
        const g2 = Math.round(gap); if (last.gap !== g2) { last.gap = g2; el.cross.style.setProperty("--gap", g2 + "px"); }
        const sc = !!e.scoped; if (last.sc !== sc) { last.sc = sc; el.scopev.hidden = !sc; el.cross.style.visibility = sc || (w.zoom && !sc) ? "hidden" : "visible"; el.hud.classList.toggle("scoped", sc); el.scope.classList.toggle("on", sc); }
        if (last.zoomBtn !== !!w.zoom) { last.zoomBtn = !!w.zoom; el.scope.hidden = !w.zoom; }
      }
      if (me) setText(el.money, "money", "$" + me.money);
      setText(el.zone, "zone", e ? zoneName(e.x, e.z) : "");
      // Buy button: only while buying is allowed.
      const canBuy = !!me && me.alive && (G.phase === "freeze" || (G.phase === "live" && t - G.liveAt < RULES.buyGrace));
      if (last.canBuy !== canBuy) { last.canBuy = canBuy; el.buybtn.hidden = !canBuy; if (!canBuy && view2.buy) openBuy(false); }
      // Plant / defuse.
      let use = "";
      if (me && me.alive) {
        const b = G.bomb;
        if (G.phase === "live" && b.st === "carried" && b.c === me.slot && inSite(me.x, me.z)) use = "HOLD TO PLANT";
        else if (G.phase === "planted" && me.team === TEAM_W && Math.hypot(me.x - b.x, me.z - b.z) < 1.7) use = me.kit ? "HOLD TO CUT (KIT)" : "HOLD TO CUT";
      }
      if (last.use !== use) { last.use = use; el.use.hidden = !use; el.uset.textContent = use; if (!use) input.use = false; }
      if (use && me) {
        const end = me.planting >= 0 ? me.planting : me.defusing, total = me.planting >= 0 ? RULES.plantTime : me.kit ? RULES.defuseKit : RULES.defuseTime;
        el.use.style.setProperty("--p", end >= 0 ? clamp01(1 - (end - t) / total).toFixed(3) : "0");
      }
      // Spectating.
      const spec = (!me || !me.alive) && e && e !== me && G.started && view2.screen === "play";
      if (last.spec !== (spec ? e.slot : -1)) { last.spec = spec ? e.slot : -1; el.spec.hidden = !spec; el.hud.classList.toggle("spec", spec); if (spec) el.spec.textContent = "WATCHING " + e.name.toUpperCase() + (e.bot ? " (BOT)" : ""); }
      // Radar.
      if (e) {
        const R = 54;
        el.rsvg.style.transform = `translate(${R}px,${R}px) rotate(${(e.yaw / DEG).toFixed(1)}deg) translate(${(-e.x * RADAR_S).toFixed(1)}px,${(-e.z * RADAR_S).toFixed(1)}px)`;
        let s = "";
        const team = me ? me.team : e.team;
        for (const o of ents) { if (!o.alive || o === e) continue; if (o.team === team) s += `<circle cx="${(o.x * RADAR_S).toFixed(1)}" cy="${(o.z * RADAR_S).toFixed(1)}" r="3.6" fill="${TEAM_HEX[o.team]}" stroke="#111" stroke-width=".6"/>`; else if (o.spotT < 1.5) s += `<circle cx="${(o.x * RADAR_S).toFixed(1)}" cy="${(o.z * RADAR_S).toFixed(1)}" r="3.6" fill="#ff3d2e" opacity="${(1 - o.spotT / 1.5).toFixed(2)}"/>`; }
        const b = G.bomb;
        if (b.st === "planted" || (b.st === "dropped" && team === TEAM_R)) s += `<rect x="${(b.x * RADAR_S - 3).toFixed(1)}" y="${(b.z * RADAR_S - 3).toFixed(1)}" width="6" height="6" fill="#ffd23d" stroke="#111" stroke-width=".6"/>`;
        if (last.rd !== s) { last.rd = s; rdots.innerHTML = s; }
      }
      // Where to go: the yard, or the charge once it is out of somebody's hands.
      let wx = 0, wy = 0, wz = 0, wl = "", dim = false;
      if (me && me.alive && e === me && canAct()) {
        const b = G.bomb, st = MAP.site, cx = (st.x0 + st.x1) / 2, cz = (st.z0 + st.z1) / 2;
        if (b.st === "planted") { wx = b.x; wy = b.y + 0.4; wz = b.z; wl = me.team === TEAM_W ? "CUT IT" : "GUARD IT"; }
        else if (b.st === "dropped" && me.team === TEAM_R) { wx = b.x; wy = b.y + 0.4; wz = b.z; wl = "THE CHARGE"; }
        else if (b.st === "carried" && b.c === me.slot && !inSite(me.x, me.z)) { wx = cx; wy = 1.2; wz = cz; wl = "PLANT HERE"; }
        else if (b.st === "carried" && me.team === TEAM_W && t - G.liveAt < 14) { wx = cx; wy = 1.2; wz = cz; wl = "HOLD THE YARD"; dim = true; }
      }
      if (wl) {
        // On screen it floats above the place; off screen it becomes an arrow at the edge with the distance.
        // Either way all of it stays inside the screen, clear of the corners the thumbs and the radar use.
        _v.set(wx, wy, wz).project(camera);
        const behind = _v.z > 1; let px = (_v.x * 0.5 + 0.5) * view.w, py = (0.5 - _v.y * 0.5) * view.h - 34;
        if (behind) { px = view.w - px; py = view.h * 0.5 + (view.h * 0.5 - py); }
        const x0 = 70, x1 = view.w - 70, y0 = parseFloat(ui.style.getPropertyValue("--st")) + 190, y1 = view.h * 0.6;
        const edge = behind || px < x0 || px > x1 || py < y0 || py > y1;
        const cx = clamp(px, x0, x1), cy = behind ? y1 : clamp(py, y0, y1);
        const dist = Math.round(Math.hypot(wx - me.x, wz - me.z));
        el.way.style.transform = `translate(${cx.toFixed(1)}px,${cy.toFixed(1)}px) translate(-50%,-50%)`;
        const txt = edge ? dist + " m" : wl + " " + dist + " m"; if (last.wayT !== txt) { last.wayT = txt; el.way.lastElementChild.textContent = txt; }
        if (last.wayE !== edge) { last.wayE = edge; el.way.classList.toggle("edge", edge); }
        if (edge) { const a2 = Math.round(Math.atan2(px - cx, -(py - cy) + (behind ? 1e3 : 0)) / DEG / 5) * 5; if (last.wayA !== a2) { last.wayA = a2; el.way.style.setProperty("--a", a2 + "deg"); } }
        const faint = !edge && Math.abs(cx - view.w / 2) < 60 && Math.abs(cy - view.h / 2) < 60;
        if (last.wayDim !== dim || last.wayF !== faint) { last.wayDim = dim; last.wayF = faint; el.way.classList.toggle("dim", dim); el.way.classList.toggle("faint", faint); }
      }
      if (last.wayOn !== !!wl) { last.wayOn = !!wl; el.way.hidden = !wl; }
      // First steps, said once each.
      if (me && me.alive && e === me) {
        const seen = settings.seenHints, tell = (bit, text, sec) => { settings.seenHints |= bit; saveSettings(); hint(text, sec); };
        if (G.phase === "live" && !(seen & 1) && t - G.liveAt > 0.4) tell(1, "Left thumb moves · right thumb looks", 5);
        else if (aim.target && !(seen & 2) && (seen & 1) && hintT <= 0) tell(2, settings.autoFire ? "Hold your sights on them: it fires itself" : "Hold FIRE, and drag it to aim", 4.5);
        else if (G.phase === "freeze" && G.round >= 2 && !(seen & 4) && me.money >= 2700 && hintT <= 0) tell(4, "BUY, then QUICK BUY: a rifle and armour", 5);
        else if (G.phase === "live" && G.round >= 2 && !(seen & 8) && t - G.liveAt > 3 && hintT <= 0) tell(8, "Stand still or crouch to shoot straight", 4.5);
      }
      // A name over my teammate.
      let tagOn = false;
      if (me && e === me) for (const o of ents) {
        if (o === me || o.team !== me.team || !o.alive) continue;
        _v.set(o.x, o.y + lerp(1.95, 1.5, o.crouchAmt), o.z).project(camera);
        if (_v.z < 1 && Math.abs(_v.x) < 1.05 && Math.abs(_v.y) < 1.05) {
          tagOn = true;
          el.tag.style.transform = `translate(${((_v.x * 0.5 + 0.5) * view.w).toFixed(1)}px,${((0.5 - _v.y * 0.5) * view.h).toFixed(1)}px)`;
          const seen = lineClear(camera.position.x, camera.position.y, camera.position.z, o.x, o.y + 1.5, o.z);
          const txt = seen ? o.name + (o.bot ? " · BOT" : "") : Math.round(Math.hypot(o.x - me.x, o.z - me.z)) + " m"; if (last.tagT !== txt) { last.tagT = txt; el.tag.firstElementChild.textContent = txt; el.tag.style.color = TEAM_HEX[o.team]; el.tag.style.opacity = seen ? "1" : ".55"; }
        }
      }
      if (last.tagOn !== tagOn) { last.tagOn = tagOn; el.tag.hidden = !tagOn; }
    }
