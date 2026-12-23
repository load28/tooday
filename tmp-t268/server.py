import http.server,ssl,json,os
F=os.environ['FAIL']
class H(http.server.BaseHTTPRequestHandler):
    protocol_version='HTTP/1.1'
    def out(s,b,**h):
        s.send_response(h.pop('code',200))
        for k,v in h.items(): s.send_header(k.replace('_','-'),v)
        s.send_header('content-type','application/json'); s.send_header('content-length',str(len(b))); s.end_headers(); s.wfile.write(b)
    def do_GET(s):
        p=s.path
        if F in p:
            print('FAIL',p,flush=True); return s.out(b'',code=503)
        print('ok',p,flush=True)
        j=lambda o:json.dumps(o).encode()
        if p=='/.well-known/terraform.json': return s.out(j({"providers.v1":"/v1/providers/","modules.v1":"/v1/modules/"}))
        if p=='/v1/modules/a/m/x/versions': return s.out(j({"modules":[{"versions":[{"version":"1.0.0"}]}]}))
        if p=='/v1/modules/a/m/x/1.0.0/download': return s.out(b'',code=204,X_Terraform_Get='https://registry.lab.test:8443/mod.zip')
        if p.startswith('/v1/providers') and p.endswith('/versions'): return s.out(j({"versions":[{"version":"1.0.0","protocols":["5.0"],"platforms":[{"os":"linux","arch":"amd64"}]}]}))
        if '/download/' in p: return s.out(j({"protocols":["5.0"],"os":"linux","arch":"amd64","filename":"terraform-provider-x_1.0.0_linux_amd64.zip","download_url":"https://registry.lab.test:8443/pkg.zip","shasums_url":"https://registry.lab.test:8443/sums","shasums_signature_url":"https://registry.lab.test:8443/sig","shasum":"0"*64,"signing_keys":{"gpg_public_keys":[]}}))
        if p.startswith('/mod.zip'):
            import io,zipfile; b=io.BytesIO(); z=zipfile.ZipFile(b,'w'); z.writestr('main.tf',''); z.close(); return s.out(b.getvalue())
        if p=='/pkg.zip': return s.out(b'not a zip')
        if p=='/sums': return s.out(('0'*64+'  terraform-provider-x_1.0.0_linux_amd64.zip\n').encode())
        if p=='/sig': return s.out(b'sig')
        s.out(b'',code=404)
    do_HEAD=do_GET
    def log_message(s,*a): pass
srv=http.server.ThreadingHTTPServer(('0.0.0.0',8443),H)
c=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER); c.load_cert_chain('c.pem','k.pem'); srv.socket=c.wrap_socket(srv.socket,server_side=True); srv.serve_forever()
