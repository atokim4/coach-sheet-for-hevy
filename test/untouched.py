"""Independent check: is everything in the filled workbook the same as before, except the cells we meant to fill?
Reads both files with openpyxl and compares the raw parts of the package too. Usage: untouched.py <before dir> <after dir>"""
import json, sys, zipfile, re, pathlib
from openpyxl import load_workbook
from openpyxl.utils import get_column_letter
def norm(c):
    # styles.xml is compared byte for byte below, so equal style ids mean equal looks
    return (c.value, c.number_format, tuple(c._style), str(c.hyperlink and c.hyperlink.target), str(c.comment and c.comment.text))
bad=0; files=0; cells=0
before,after=map(pathlib.Path,sys.argv[1:3])
for f in sorted(after.iterdir()):
    if f.suffix not in('.xlsx','.csv'): continue
    files+=1; w=json.load(open(after/(f.stem+'.writes.json'))); src=before/f.name; said=[]
    if f.suffix=='.csv':
        import csv, io
        rd=lambda q:(lambda t: list(csv.reader(io.StringIO(t,newline=''),delimiter=';' if t.count(';')>t.count(',') else ',')))(q.read_bytes().decode('utf-8-sig'))
        a,b=rd(src),rd(f); want={(x['row'],x['col']):str(x['value']) for x in w}
        x,y=src.read_bytes().split(b'\n'),f.read_bytes().split(b'\n'); rows={x['row'] for x in w}
        if not any(b'"' in l and l.count(b'"')%2 for l in x) and any(i+1 not in rows and p!=q for i,(p,q) in enumerate(zip(x,y))) or len(x)!=len(y): said.append('bytes of another line')
        for r in range(len(b)):
            for c in range(len(b[r])):
                old=a[r][c] if c<len(a[r]) else ''; cells+=1
                if (r+1,c+1) in want:
                    if old.strip() or b[r][c].replace(',','.')!=want[(r+1,c+1)].replace(',','.'): said.append(f'{r+1},{c+1}')
                elif old!=b[r][c]: said.append(f'{r+1},{c+1} changed')
    else:
        want={(x['sheet'],x['row'],x['col']):x['value'] for x in w}
        for formulas in (True,False):
            A,B=load_workbook(src,data_only=not formulas),load_workbook(f,data_only=not formulas)
            if A.sheetnames!=B.sheetnames: said.append('sheets')
            for sa,sb in zip(A,B):
                for k in ('freeze_panes','sheet_state','print_area'):
                    if str(getattr(sa,k))!=str(getattr(sb,k)): said.append(f'{sa.title} {k}')
                if sorted(map(str,sa.merged_cells.ranges))!=sorted(map(str,sb.merged_cells.ranges)): said.append('merges')
                if {k:(v.width,v.hidden) for k,v in sa.column_dimensions.items()}!={k:(v.width,v.hidden) for k,v in sb.column_dimensions.items()}: said.append('widths')
                if {k:(v.height,v.hidden) for k,v in sa.row_dimensions.items() if v.height or v.hidden}!={k:(v.height,v.hidden) for k,v in sb.row_dimensions.items() if v.height or v.hidden}: said.append('heights')
                for r in range(1,max(sa.max_row,sb.max_row)+1):
                    for c in range(1,max(sa.max_column,sb.max_column)+1):
                        x,y=sa.cell(r,c),sb.cell(r,c); at=(sa.title,r,c); cells+=1
                        if at in want:
                            if str(y.value)!=str(want[at]) and y.value!=want[at]: said.append(f'{at} holds {y.value}')
                            if x.value is not None: said.append(f'{at} was not empty')
                            if x.has_style and norm(x)[1:]!=norm(y)[1:]: said.append(f'{at} style')
                        elif norm(x)!=norm(y): said.append(f'{at} changed: {x.value!r} -> {y.value!r}')
        za,zb=zipfile.ZipFile(src),zipfile.ZipFile(f)
        if za.namelist()!=zb.namelist(): said.append('package parts')
        touched=0
        for n in za.namelist():
            x,y=za.read(n),zb.read(n)
            if x==y: continue
            if n.endswith('workbook.xml'):
                if re.sub(rb'<calcPr[^>]*/>',b'',x)!=re.sub(rb'<calcPr[^>]*/>',b'',y): said.append('workbook.xml')
            elif '/worksheets/' in n:
                touched+=1
                split=lambda z: re.split(rb'<(?:\w+:)?sheetData\s*/?>|</(?:\w+:)?sheetData>',z)
                p,q=split(x),split(y)
                if re.sub(rb'<(?:\w+:)?dimension[^>]*/>',b'',p[0])!=re.sub(rb'<(?:\w+:)?dimension[^>]*/>',b'',q[0]) or p[-1]!=q[-1]: said.append(f'{n}: something around the cells changed')
                raw=lambda z: {re.search(rb'\sr="([A-Z]+\d+)"',m.group(0)).group(1).decode():m.group(0) for m in re.finditer(rb'<(?:\w+:)?c\s[^>]*?(?:/>|>.*?</(?:\w+:)?c>)',z,re.S)}
                refs={get_column_letter(c)+str(r) for _,r,c in want}
                cx,cy=raw(x),raw(y)
                for k in cx.keys()|cy.keys():
                    if k not in refs and cx.get(k)!=cy.get(k): said.append(f'{n} {k} raw')
            else: said.append(f'{n} changed')
    bad+=bool(said); print('SAME   ' if not said else 'CHANGED',f.name,len(w),'cells filled',said[:5])
print(f'{files-bad} of {files} files untouched outside the filled cells, {cells} cells compared'); sys.exit(bool(bad))
