import {
  Box, BookOpen, GraduationCap, Settings, CircleHelp, Volume2, VolumeX,
  Maximize, Minimize, Rotate3d, Plus, Minus, RotateCcw, ChevronDown, ChevronLeft, ChevronRight,
  SlidersVertical, MapPin, Hand, Lightbulb, Play, Square, ListMusic, Check, X,
  RefreshCw, ArrowRight, Info
} from 'lucide'
const icons = {
  Box, BookOpen, GraduationCap, Settings, CircleHelp, Volume2, VolumeX,
  Maximize, Minimize, Rotate3d, Plus, Minus, RotateCcw, ChevronDown, ChevronLeft, ChevronRight,
  SlidersVertical, MapPin, Hand, Lightbulb, Play, Square, ListMusic, Check, X,
  RefreshCw, ArrowRight, Info
}
export const $ = selector => document.querySelector(selector)
export const $$ = selector => [...document.querySelectorAll(selector)]
export function icon(name) {
  const fill = ['Play','Square'].includes(name) ? 'currentColor' : 'none'
  const paths = icons[name].map(([tag,attrs])=>'<'+tag+' '+Object.entries(attrs).map(([k,v]) => k+'="'+v+'"').join(' ')+'/>').join('')
  return '<svg class="ico" viewBox="0 0 24 24" fill="'+fill+'" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+paths+'</svg>'
}
export function paintIcons() {
  $$('[data-i]').forEach(el => { el.outerHTML = icon(el.dataset.i) })
}
export function pressed(selector, test) {
  $$(selector).forEach(el=>el.setAttribute('aria-pressed',String(test(el))))
}
let toastTime
export function toast(message) {
  clearTimeout(toastTime)
  $('#toast').textContent = message
  $('#toast').hidden = false
  toastTime = setTimeout(()=>$('#toast').hidden = true, 2700)
}
