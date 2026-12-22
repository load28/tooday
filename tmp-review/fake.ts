type Version = { value: string; stages: string[] };
type Secret = { name: string; versions: Map<string, Version> };

const region = 'ap-northeast-2';
const arnOf = (name: string) => `arn:aws:secretsmanager:${region}:111122223333:secret:${name}-AbCdEf`;

export function startFakeAws(port = 0) {
  const secrets = new Map<string, Secret>();
  const redisTokens: string[] = [];
  const calls: string[] = [];
  const writes = new Map<string, string[]>();
  let group: string | null = null;
  let accepted: string[] = [];
  let failModify = false;
  let failDescribeAfterModify = 0;
  let modified = 0;
  const find = (id: string) => [...secrets.values()].find((s) => s.name === id || arnOf(s.name) === id);
  const put = (secret: Secret, value: string, id = crypto.randomUUID()) => {
    for (const version of secret.versions.values()) {
      version.stages = version.stages.filter((stage) => stage !== 'AWSPREVIOUS');
      if (version.stages.includes('AWSCURRENT')) version.stages = ['AWSPREVIOUS'];
    }
    secret.versions.set(id, { value, stages: ['AWSCURRENT'] });
    return id;
  };
  const notFound = () =>
    Response.json({ __type: 'ResourceNotFoundException', Message: "Secrets Manager can't find it" }, { status: 400 });

  const secretsManager = (action: string, body: Record<string, any>): Response => {
    if (action === 'CreateSecret') {
      secrets.set(body.Name, { name: body.Name, versions: new Map() });
      return Response.json({ ARN: arnOf(body.Name), Name: body.Name });
    }
    const secret = find(body.SecretId);
    if (!secret) return notFound();
    const base = { ARN: arnOf(secret.name), Name: secret.name };
    switch (action) {
      case 'DescribeSecret':
        return Response.json({ ...base, RotationEnabled: false, Tags: [] });
      case 'GetResourcePolicy':
        return Response.json(base);
      case 'PutSecretValue': {
        const id = put(secret, body.SecretString, body.ClientRequestToken);
        writes.set(secret.name, [...(writes.get(secret.name) ?? []), body.SecretString]);
        return Response.json({ ...base, VersionId: id, VersionStages: ['AWSCURRENT'] });
      }
      case 'ListSecretVersionIds':
        return Response.json({
          ...base,
          Versions: [...secret.versions].map(([VersionId, { stages }]) => ({ VersionId, VersionStages: stages, CreatedDate: 1 })),
        });
      case 'GetSecretValue': {
        const entry = body.VersionId
          ? ([body.VersionId, secret.versions.get(body.VersionId)] as const)
          : [...secret.versions].find(([, v]) => v.stages.includes(body.VersionStage ?? 'AWSCURRENT'));
        if (!entry?.[1]) return notFound();
        return Response.json({
          ...base,
          VersionId: entry[0],
          SecretString: entry[1].value,
          VersionStages: entry[1].stages,
          CreatedDate: 1,
        });
      }
      case 'UpdateSecretVersionStage': {
        const from = secret.versions.get(body.RemoveFromVersionId);
        if (from) from.stages = from.stages.filter((stage) => stage !== body.VersionStage);
        return Response.json(base);
      }
      case 'DeleteSecret':
        secrets.delete(secret.name);
        return Response.json({ ...base, DeletionDate: 1 });
      default:
        return Response.json({ __type: 'InvalidAction', Message: action }, { status: 400 });
    }
  };

  const xml = (action: string, result: string) =>
    new Response(
      `<${action}Response xmlns="http://elasticache.amazonaws.com/doc/2015-02-02/"><${action}Result>${result}</${action}Result><ResponseMetadata><RequestId>r</RequestId></ResponseMetadata></${action}Response>`,
      { headers: { 'content-type': 'text/xml' } },
    );
  const xmlError = (code: string) =>
    new Response(`<ErrorResponse><Error><Type>Sender</Type><Code>${code}</Code><Message>${code}</Message></Error><RequestId>r</RequestId></ErrorResponse>`, {
      status: code.endsWith('NotFoundFault') ? 404 : 400,
      headers: { 'content-type': 'text/xml' },
    });
  const member = (id: string, role: string) =>
    `<NodeGroupMember><CacheClusterId>${id}</CacheClusterId><CacheNodeId>0001</CacheNodeId><CurrentRole>${role}</CurrentRole><PreferredAvailabilityZone>${region}a</PreferredAvailabilityZone></NodeGroupMember>`;
  const groupXml = (id: string) =>
    `<ReplicationGroupId>${id}</ReplicationGroupId><ARN>arn:aws:elasticache:${region}:111122223333:replicationgroup:${id}</ARN><Description>x</Description><Status>available</Status><Engine>redis</Engine>` +
    `<MemberClusters><ClusterId>${id}-001</ClusterId><ClusterId>${id}-002</ClusterId></MemberClusters>` +
    `<NodeGroups><NodeGroup><NodeGroupId>0001</NodeGroupId><Status>available</Status><PrimaryEndpoint><Address>redis.example.com</Address><Port>6379</Port></PrimaryEndpoint><ReaderEndpoint><Address>redis-ro.example.com</Address><Port>6379</Port></ReaderEndpoint><NodeGroupMembers>${member(`${id}-001`, 'primary')}${member(`${id}-002`, 'replica')}</NodeGroupMembers></NodeGroup></NodeGroups>` +
    `<AutomaticFailover>enabled</AutomaticFailover><MultiAZ>enabled</MultiAZ><ClusterEnabled>false</ClusterEnabled><ClusterMode>disabled</ClusterMode><CacheNodeType>cache.t4g.small</CacheNodeType><AuthTokenEnabled>true</AuthTokenEnabled><TransitEncryptionEnabled>true</TransitEncryptionEnabled><TransitEncryptionMode>required</TransitEncryptionMode><AtRestEncryptionEnabled>true</AtRestEncryptionEnabled><SnapshotRetentionLimit>3</SnapshotRetentionLimit><SnapshotWindow>01:00-02:00</SnapshotWindow><DataTiering>disabled</DataTiering><NetworkType>ipv4</NetworkType><IpDiscovery>ipv4</IpDiscovery>`;
  const clusterXml = (id: string) =>
    `<CacheCluster><CacheClusterId>${id}</CacheClusterId><CacheClusterStatus>available</CacheClusterStatus><Engine>redis</Engine><EngineVersion>7.1.0</EngineVersion><CacheNodeType>cache.t4g.small</CacheNodeType><NumCacheNodes>1</NumCacheNodes><AuthTokenEnabled>true</AuthTokenEnabled><TransitEncryptionEnabled>true</TransitEncryptionEnabled><TransitEncryptionMode>required</TransitEncryptionMode><AtRestEncryptionEnabled>true</AtRestEncryptionEnabled><AutoMinorVersionUpgrade>true</AutoMinorVersionUpgrade><PreferredMaintenanceWindow>sun:05:00-sun:06:00</PreferredMaintenanceWindow><SnapshotRetentionLimit>3</SnapshotRetentionLimit><SnapshotWindow>01:00-02:00</SnapshotWindow><CacheSubnetGroupName>g</CacheSubnetGroupName></CacheCluster>`;

  const elastiCache = (form: URLSearchParams): Response => {
    const action = form.get('Action') ?? '';
    switch (action) {
      case 'CreateReplicationGroup':
        group = form.get('ReplicationGroupId');
        redisTokens.push(form.get('AuthToken') ?? '');
        accepted = [form.get('AuthToken') ?? ''];
        return xml(action, `<ReplicationGroup>${groupXml(group ?? '')}</ReplicationGroup>`);
      case 'ModifyReplicationGroup':
        if (failModify) {
          failModify = false;
          return xmlError('InvalidReplicationGroupState');
        }
        modified = failDescribeAfterModify;
        failDescribeAfterModify = 0;
        if (form.has('AuthToken')) {
          const token = form.get('AuthToken') ?? '';
          redisTokens.push(token);
          accepted = form.get('AuthTokenUpdateStrategy') === 'SET' ? [token] : [...accepted.slice(-1), token];
        }
        return xml(action, `<ReplicationGroup>${groupXml(group ?? '')}</ReplicationGroup>`);
      case 'DescribeReplicationGroups':
        if (modified > 0) {
          modified -= 1;
          return xmlError('InvalidParameterValue');
        }
        return group === null
          ? xmlError('ReplicationGroupNotFoundFault')
          : xml(action, `<ReplicationGroups><ReplicationGroup>${groupXml(group)}</ReplicationGroup></ReplicationGroups>`);
      case 'DeleteReplicationGroup': {
        const deleted = groupXml(group ?? '');
        group = null;
        return xml(action, `<ReplicationGroup>${deleted}</ReplicationGroup>`);
      }
      case 'DescribeCacheClusters': {
        const id = form.get('CacheClusterId');
        return xml(action, `<CacheClusters>${(id ? [id] : [`${group}-001`, `${group}-002`]).map(clusterXml).join('')}</CacheClusters>`);
      }
      case 'ListTagsForResource':
        return xml(action, '<TagList></TagList>');
      default:
        return xmlError(`Unsupported${action}`);
    }
  };

  const server = Bun.serve({
    port,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === '/_/dump') {
        return Response.json({
          redisTokens,
          accepted,
          calls,
          secrets: [...secrets.values()].map(({ name, versions }) => ({ name, versions: [...versions.values()] })),
        });
      }
      if (pathname === '/_/put') {
        const { name, value } = (await request.json()) as { name: string; value: string };
        put(find(name) as Secret, value);
        return new Response('ok');
      }
      if (pathname === '/_/fail-modify') {
        failModify = true;
        return new Response('ok');
      }
      if (pathname === '/_/fail-after-modify') {
        failDescribeAfterModify = 1;
        return new Response('ok');
      }
      if (pathname === '/_/prune') {
        for (const { versions } of secrets.values()) for (const [id, v] of versions) if (v.stages.length === 0) versions.delete(id);
        return new Response('ok');
      }
      const target = request.headers.get('x-amz-target');
      if (target?.startsWith('secretsmanager.')) {
        const action = target.slice('secretsmanager.'.length);
        const body = (await request.json()) as Record<string, any>;
        calls.push(`${action} ${body.SecretId ?? body.Name}`);
        return secretsManager(action, body);
      }
      const form = new URLSearchParams(await request.text());
      calls.push(`${form.get('Action')}`);
      return elastiCache(form);
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, secrets, redisTokens, calls, writes, stop: () => server.stop(true) };
}

if (import.meta.main) console.log(startFakeAws(Number(process.argv[2])).url);
