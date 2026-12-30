import React from 'react';
import {it,expect,vi} from 'vitest';
import {render,screen,fireEvent} from '@testing-library/react';
import {CreativeImageLightbox} from '../videoStudio/modeling/CreativeImageLightbox';
it('keeps enlargement local, supports Escape and restores focus and scroll on exit',()=>{
 const trigger=document.createElement('button');document.body.append(trigger);trigger.focus();
 const previous=document.body.style.overflow,close=vi.fn(),error=vi.fn();
 const view=render(<CreativeImageLightbox src="blob:verified-frame" frame={49} onClose={close} onError={error}/>);
 expect(screen.getByRole('dialog',{name:'放大小样'})).toBeTruthy();expect(document.body.style.overflow).toBe('hidden');
 fireEvent.keyDown(document,{key:'Escape'});expect(close).toHaveBeenCalledTimes(1);expect(error).not.toHaveBeenCalled();
 view.unmount();expect(document.body.style.overflow).toBe(previous);expect(document.activeElement).toBe(trigger);trigger.remove();
});
