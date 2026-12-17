/**
 * Only the isolated build process runs this shim. Leave approved.py, the
 * project fingerprint, the render worker and the saved .blend native.
 */
export const blenderMixCompatibility = `def _studio_build(source):
 scope={'__name__':'__main__'}
 filename='<approved-scene>'
 if b'CompositorNodeMixRGB' not in source or hasattr(bpy.types,'CompositorNodeMixRGB'):
  exec(compile(source,filename,'exec'),scope)
  return
 import ast
 tree=ast.parse(source,filename)
 converted={}
 class Ports(tuple):
  def __getitem__(self,key):
   if isinstance(key,str):
    names=('Fac','Color1','Color2') if len(self)==3 else ('Image',)
    if key not in names: raise KeyError(key)
    key=names.index(key)
   return super().__getitem__(key)
  def get(self,key,default=None):
   try: return self[key]
   except KeyError: return default
 def make(factory,*args,**kwargs):
  # Resolve aliases such as N = tree.nodes.new without guessing variable names.
  if type(factory).__name__!='bpy_func' or not (factory.__doc__ or '').startswith('Nodes.new('):
   return factory(*args,**kwargs)
  node=factory('ShaderNodeMix')
  node.data_type='RGBA'
  def port(items,name,kind):
   return next(x for x in items if x.enabled and x.name==name and x.type==kind)
  converted[node]={'inputs':Ports((port(node.inputs,'Factor','VALUE'),port(node.inputs,'A','RGBA'),port(node.inputs,'B','RGBA'))),
                   'outputs':Ports((port(node.outputs,'Result','RGBA'),))}
  return node
 def ports(owner,field):
  if isinstance(owner,bpy.types.ShaderNodeMix) and owner in converted:
   return converted[owner][field]
  return getattr(owner,field)
 # Only adapt literal constructor calls and socket reads. Never replace text
 # in comments, labels or shader code. Keep original source lines for diagnostics.
 def name(base):
  while base.encode() in source: base+='_'
  return base
 make_id=name('_studio_legacy_mix')
 ports_id=name('_studio_legacy_sockets')
 class LegacyMix(ast.NodeTransformer):
  def visit_Call(self,node):
   self.generic_visit(node)
   if len(node.args)+len(node.keywords)!=1: return node
   value=node.args[0] if node.args else node.keywords[0].value if node.keywords[0].arg=='type' else None
   if isinstance(value,ast.Constant) and value.value=='CompositorNodeMixRGB':
    node.args.insert(0,node.func)
    node.func=ast.Name(id=make_id,ctx=ast.Load())
   return node
  def visit_Attribute(self,node):
   self.generic_visit(node)
   if node.attr in ('inputs','outputs') and isinstance(node.ctx,ast.Load):
    return ast.copy_location(ast.Call(func=ast.Name(id=ports_id,ctx=ast.Load()),args=[node.value,ast.Constant(node.attr)],keywords=[]),node)
   return node
 scope[make_id]=make
 scope[ports_id]=ports
 exec(compile(ast.fix_missing_locations(LegacyMix().visit(tree)),filename,'exec'),scope)`;
