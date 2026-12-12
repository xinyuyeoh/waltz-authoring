/* Twenty teams share one board. Outside numbers identify their entry gates. */
(function(root){
  const colors=['#60d8ff','#ffc15a','#80eea0','#ec94ff','#ff917c','#a7adff','#d7f057','#42e2c4','#ff80bc','#82adff','#ffe49a','#bd91ff','#53c67d','#ffad55','#c4f8ff','#ffadcb','#a5d857','#47b6ef','#dfc2ff','#fff5d6'];
  const lanes=[4,11,18,5,12,19,7,14,1,8,13,17,3,9,0,15,10,2,16,6];
  const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const pad=id=>String(id).padStart(2,'0');
  // Assign one horizontal offset per column and one vertical offset per row.
  // Teams sharing a landing or tap get different tracks through that cell.
  function planOffsets(p,rules){
    const n=p.size,visitors=Array.from({length:n*n},()=>new Set());
    const mark=(id,[x,y])=>{if(x>=0&&x<n&&y>=0&&y<n)visitors[y*n+x].add(id);};
    for(const t of p.dancers){
      t.points.slice(1).forEach(q=>mark(t.id,q));
      t.split.forEach((axis,j)=>{
        const q=t.points[3*j+3];
        if(q&&Number.isInteger(axis)&&axis>=0&&axis<4)rules.splitFeet(q,axis).forEach(foot=>mark(t.id,foot));
      });
    }
    function trackOffsets(cells,order){
      const neighbors=new Map();
      for(const ids of cells)for(const id of ids){
        if(!neighbors.has(id))neighbors.set(id,new Set());
        for(const other of ids)if(other!==id)neighbors.get(id).add(other);
      }
      const slots=new Map(),pending=new Set(neighbors.keys());
      // Each connected group can center its own tracks. Independent groups
      // do not consume room on opposite ends of a long row or column.
      while(pending.size){
        const component=[],queue=[pending.values().next().value];
        for(const id of queue){
          if(!pending.delete(id))continue;
          component.push(id);
          queue.push(...neighbors.get(id));
        }
        const color=new Map(),available=new Set(component);
        const preference=id=>order[(id-1)%order.length];
        const compare=(a,b)=>neighbors.get(b).size-neighbors.get(a).size||preference(a)-preference(b);
        while(available.size){
          let next,occupied;
          for(const id of available){
            const used=new Set([...neighbors.get(id)].filter(other=>color.has(other)).map(other=>color.get(other)));
            if(next===undefined||used.size>occupied.size||used.size===occupied.size&&compare(id,next)<0){
              next=id;occupied=used;
            }
          }
          let lane=0;
          while(occupied.has(lane))lane++;
          color.set(next,lane);available.delete(next);
        }
        const last=Math.max(...color.values()),gap=Math.min(14,60/Math.max(1,last));
        for(const [id,lane] of color)slots.set(id,(lane-last/2)*gap);
      }
      return slots;
    }
    const horizontal=[],vertical=[],ids=p.dancers.map(t=>t.id).sort((a,b)=>a-b);
    for(let k=0;k<n;k++){
      horizontal.push(trackOffsets(visitors.slice(k*n,(k+1)*n),lanes));
      vertical.push(trackOffsets(Array.from({length:n},(_,y)=>visitors[y*n+k]),ids));
    }
    return (id,[x,y])=>[(vertical[x]?.get(id)??0)/100,(horizontal[y]?.get(id)??0)/100];
  }
  function svg(p,{focus=null,exporting=false,title='',subtitle=''}={}){
    const n=p.size,W=900,H=exporting?1100:900,M=100,B=700,S=B/n;
    const rules=createWaltzRules(n),offset=planOffsets(p,rules);
    const at=(t,q)=>{
      const [dx,dy]=offset(t.id,q);
      return [M+(q[0]+.5+dx)*S,M+(q[1]+.5+dy)*S];
    };
    const line=(a,b,c,w,dash='')=>`<path d="M${a[0]} ${a[1]}L${b[0]} ${b[1]}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" ${dash?`stroke-dasharray="${dash}"`:''}/>`;
    const text=(value,x,y,size,color,extra='')=>`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" text-anchor="middle" dominant-baseline="central" font-family="Arial,PingFang SC,sans-serif" font-weight="600" ${extra}>${escape(value)}</text>`;
    let out=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="20组舞队同屏路径总览，外侧数字为舞队编号，入场箭头指向进入格" data-overview="true"><rect width="${W}" height="${H}" rx="8" fill="#06131f"/>`;
    for(let j=0;j<n;j++)for(let i=0;i<n;i++)out+=`<rect x="${M+i*S}" y="${M+j*S}" width="${S}" height="${S}" fill="${(i+j)%2?'#0c2030':'#091a29'}"/>`;
    for(let j=0;j<=n;j++){out+=line([M+j*S,M],[M+j*S,M+B],j===0||j===n?'#59798e':'#28475d',j===0||j===n?1.8:1);out+=line([M,M+j*S],[M+B,M+j*S],j===0||j===n?'#59798e':'#28475d',j===0||j===n?1.8:1);if(j<n){out+=text(String.fromCharCode(65+j),M+(j+.5)*S,48,19,'#9eb9cc');out+=text(j+1,48,M+(j+.5)*S,19,'#9eb9cc');}}
    const ordered=p.dancers.slice().sort((a,b)=>Number(a.id===focus)-Number(b.id===focus)),badges=[];
    for(const t of ordered){
      const i=(t.id-1)%20,c=colors[i],active=t.id===focus,muted=focus!==null&&!active,points=t.points.slice(1),w=active?Math.max(3.5,29/n):Math.max(1.6,17/n),edges=new Set();
      const edge=(a,b)=>[String(a),String(b)].sort().join('/');
      out+=`<g data-route-team="${t.id}" opacity="${muted?.13:1}">`;
      const arrows=new Map();
      for(let j=1;j<points.length;j++){
        const from=points[j-1],to=points[j],key=edge(from,to),a=at(t,from),b=at(t,to);
        if(!edges.has(key)){
          edges.add(key);
          out+=line(a,b,'#030a12',w+2.4)+line(a,b,c,w);
        }
        arrows.set(from+'>'+to,{a,b,reverse:to+'>'+from});
      }
      // Draw each direction once, after its road. A return trip gets two
      // distinct arrows toward opposite ends of the same segment.
      for(const {a,b,reverse} of arrows.values()){
        const dx=b[0]-a[0],dy=b[1]-a[1],distance=Math.hypot(dx,dy);
        const along=arrows.has(reverse)?.74:.60;
        const angle=Math.atan2(dy,dx)*180/Math.PI,x=a[0]+dx*along,y=a[1]+dy*along,h=Math.min(active?7.5:5.6,distance*.19);
        out+=`<path d="M${-h} ${-h*.72}L${h} 0L${-h} ${h*.72}L${-h*.45} 0Z" transform="translate(${x} ${y}) rotate(${angle})" fill="${c}" stroke="#06131f" stroke-width=".7"/>`;
      }
      for(let j=0;j<t.split.length;j++){
        const q=t.points[3*j+3],axis=t.split[j];if(!q||!Number.isInteger(axis)||axis<0||axis>3)continue;
        for(const foot of rules.splitFeet(q,axis)){
          const a=at(t,q),b=[a[0]+(foot[0]-q[0])*S,a[1]+(foot[1]-q[1])*S];
          if(edges.has(edge(q,foot))){const axis=q[0]===foot[0]?0:1;a[axis]+=w*2.2;b[axis]+=w*2.2;}
          out+=line(a,b,'#06131f',w+2,'6 5')+`<g opacity="${active?1:.45}">`+line(a,b,c,Math.max(1.3,w*.8),'6 5')+'</g>';
          const r=active?4.5:3;out+=`<rect x="${b[0]-r}" y="${b[1]-r}" width="${r*2}" height="${r*2}" rx="1.2" opacity="${active?1:.65}" fill="#06131f" stroke="${c}" stroke-width="${active?2:1.5}"/>`;
        }
      }
      if(points.length){const end=at(t,points.at(-1));out+=`<circle cx="${end[0]}" cy="${end[1]}" r="${active?6:4}" fill="#06131f" stroke="${c}" stroke-width="${active?2.5:1.6}"/>`;badges.push({t,c,active,muted,origin:at(t,points[0])});}
      out+='</g>';
    }
    // Outside labels follow the real entry edge. Leaders stop outside the
    // board; the entry arrow stays entirely outside, pointing toward the gate.
    const sides={top:[],right:[],bottom:[],left:[]};
    for(const badge of badges){
      const from=badge.t.points[0];
      const side=from[1]<0?'top':from[0]>=n?'right':from[1]>=n?'bottom':'left';
      sides[side].push(badge);
    }
    for(const [side,list]of Object.entries(sides)){
      const horizontal=side==='top'||side==='bottom',axis=horizontal?0:1;
      list.sort((a,b)=>a.origin[axis]-b.origin[axis]||a.t.id-b.t.id);
      const low=M+18,high=M+B-18,gap=Math.min(35,(high-low)/Math.max(1,list.length-1));
      const positions=list.map((b,j)=>Math.max(low,Math.min(high,b.origin[axis])));
      for(let j=1;j<positions.length;j++)positions[j]=Math.max(positions[j],positions[j-1]+gap);
      if(positions.length&&positions.at(-1)>high){positions[positions.length-1]=high;for(let j=positions.length-2;j>=0;j--)positions[j]=Math.min(positions[j],positions[j+1]-gap);}
      for(const [j,badge]of list.entries()){
        const {t,c,active,muted,origin}=badge,inward=side==='top'?[0,1]:side==='right'?[-1,0]:side==='bottom'?[0,-1]:[1,0];
        const boundary=side==='top'||side==='left'?M:M+B,outer=side==='top'||side==='left'?27:W-27;
        const pos=horizontal?[positions[j],outer]:[outer,positions[j]],gate=horizontal?[origin[0],boundary]:[boundary,origin[1]];
        const tail=[gate[0]-inward[0]*30,gate[1]-inward[1]*30];
        const tip=[gate[0]-inward[0]*8,gate[1]-inward[1]*8];
        // Turn the fine label connector outside the grid, away from the route.
        const rail=boundary-inward[horizontal?1:0]*(35+j*.7);
        const start=horizontal?[pos[0],pos[1]+inward[1]*14]:[pos[0]+inward[0]*18,pos[1]];
        const bend1=horizontal?[start[0],rail]:[rail,start[1]],bend2=horizontal?[tail[0],rail]:[rail,tail[1]];
        out+=`<g class="overview-badge" data-focus-team="${t.id}" data-entry-side="${side}" role="button" tabindex="0" aria-label="${pad(t.id)}号舞队，从${{top:'上',right:'右',bottom:'下',left:'左'}[side]}侧进入，点击突出路线" opacity="${muted?.4:1}"><title>${pad(t.id)}号舞队 · 入场到 ${String.fromCharCode(65+t.points[1][0])}${t.points[1][1]+1}</title>`;
        out+=`<path d="M${start.join(' ')} L${bend1.join(' ')} L${bend2.join(' ')} L${tail.join(' ')}" stroke="${c}" stroke-width="1.2" fill="none" opacity=".7"/>`;
        out+=`<g data-entry-arrow="${t.id}" data-entry-direction="${(t.moves[0])}" data-entry-x="${tip[0]}" data-entry-y="${tip[1]}" data-target-x="${origin[0]}" data-target-y="${origin[1]}">`;
        const width=active?3:2.2,head=active?12:10,angle=Math.atan2(inward[1],inward[0])*180/Math.PI;
        out+=line(tail,tip,'#06131f',width+1.8)+line(tail,tip,c,width);
        // An open, slender arrow keeps the entry readable without a heavy icon.
        const transform=`translate(${tip[0]} ${tip[1]}) rotate(${angle})`;
        const arrowShape=`M${-head} ${-head*.56} L0 0 L${-head} ${head*.56}`;
        out+=`<path d="${arrowShape}" transform="${transform}" fill="none" stroke="#06131f" stroke-width="${width+2}" stroke-linecap="round" stroke-linejoin="round"/><path d="${arrowShape}" transform="${transform}" fill="none" stroke="${c}" stroke-width="${width+.4}" stroke-linecap="round" stroke-linejoin="round"/>`;
        out+='</g>';
        out+=line(gate,origin,c,1.2);
        if(active)out+=`<rect x="${pos[0]-20}" y="${pos[1]-17}" width="40" height="34" rx="8" fill="none" stroke="${c}" stroke-width="1.5"/>`;
        out+=`<rect data-team-label="${t.id}" x="${pos[0]-16}" y="${pos[1]-13}" width="32" height="26" rx="6" fill="#102c3d" stroke="${c}" stroke-width="1.4"/>`+text(pad(t.id),pos[0],pos[1]+.4,12,c,'pointer-events="none"')+'</g>';
      }
    }
    if(exporting){out+=text(title||'命运华尔兹 · 20组舞队同屏路径总览',450,943,25,'#e6f1f9');out+=text('外侧编号 = 舞队    入场箭头 = 进入格及方向    实线 = 行进',450,986,16,'#a5bfd1');out+=text('虚线与方块 = 双分点地    空心圆 = 终点',450,1016,16,'#a5bfd1');out+=text(subtitle,450,1060,14,'#7196af');}
    return out+'</svg>';
  }
  root.WaltzOverview={svg,colors};
})(globalThis);
