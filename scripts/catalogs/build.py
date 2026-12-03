import json, importlib, sys, collections, os
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
repo=os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "")
hs={c:d for c,d in json.load(open(repo+"apps/web/src/lib/hs/hs6.json"))["subheadings"]}
bad=0
for mod in ["electronics","apparel"]:
    m=importlib.import_module(mod)
    groups=[]; n=0; names=collections.Counter(); al=collections.Counter()
    for gr in m.G:
        items=[]
        for (name,code,aliases,c,note,u) in gr["items"]:
            n+=1; names[name]+=1
            if code not in hs: print("BAD CODE",mod,code,name); bad+=1
            it={"n":name,"hs":code}
            if aliases: it["aliases"]=aliases
            it["c"]=c
            if note: it["note"]=note
            if u and u!="piece": it["u"]=u
            items.append(it)
        groups.append({"id":gr["id"],"name":gr["name"],"items":items})
    for k,v in names.items():
        if v>1: print("DUP NAME",k)
    json.dump({"_meta":m.META,"groups":groups},open(repo+f"apps/web/src/lib/hs/catalogs/{mod}.json","w"),ensure_ascii=False,indent=1)
    print(mod,n,"items",len(groups),"groups", sum(1 for g in groups for i in g["items"] if i["c"]=="check"),"check")
    if "--review" in sys.argv:
        for g in groups:
            for i in g["items"]: print(f'{i["hs"]} | {i["n"][:52]:52} | {hs.get(i["hs"],"?")[:95]}')
sys.exit(1 if bad else 0)
