import {boundsOf, drawStroke} from './render-core.js';

// Keep a fixed-size raster independent of the main viewport's eviction policy.
export function createOverview() {
  const side=navigator.maxTouchPoints>0 ? 640 : 1024;
  let image, box, frame;
  function expand() {
    const zoom=side/Math.max(512,1.3*(box.right-box.left),1.3*(box.bottom-box.top));
    const x=box.left+(box.right-box.left-side/zoom)/2;
    const y=box.top+(box.bottom-box.top-side/zoom)/2;
    const next=document.createElement('canvas');
    next.width=next.height=side;
    if (image) {
      const width=side*zoom/frame.zoom;
      next.getContext('2d').drawImage(image,(frame.x-x)*zoom,(frame.y-y)*zoom,width,width);
    }
    frame={x,y,zoom};
    image=next;
  }
  return {
    clear() { image=box=frame=null; },
    get bounds() { return box; },
    add(mark) {
      const b=boundsOf(mark);
      if (!box) box=b;
      else {
        box.left=Math.min(box.left,b.left);
        box.top=Math.min(box.top,b.top);
        box.right=Math.max(box.right,b.right);
        box.bottom=Math.max(box.bottom,b.bottom);
      }
      if (!frame || box.left<frame.x || box.top<frame.y ||
          box.right>frame.x+side/frame.zoom || box.bottom>frame.y+side/frame.zoom) expand();
      const c=image.getContext('2d');
      c.setTransform(frame.zoom,0,0,frame.zoom,0,0);
      drawStroke(c,mark,frame);
    },
    paint(ctx,x,y,scale) {
      if (!image) return;
      const width=side*scale/frame.zoom;
      ctx.drawImage(image,(frame.x-x)*scale,(frame.y-y)*scale,width,width);
    }
  };
}
