const accountId = '111122223333';
const region = 'ap-northeast-2';
const redisHost = 'redis.example.com';

type SecretVersion = { readonly id: string; readonly value: string };
type SecretsManagerInput = {
  readonly Name?: string;
  readonly SecretId?: string;
  readonly SecretString?: string;
  readonly ClientRequestToken?: string;
  readonly VersionId?: string;
};

type SecretWrite = { readonly name: string; readonly value: string };

const secretsManagerError = (type: string, message: string): Response =>
  Response.json({ __type: type, message }, { status: 400 });

const secretsManager = (
  secrets: Map<string, SecretVersion[]>,
  writes: SecretWrite[],
  action: string,
  input: SecretsManagerInput,
): Response => {
  const prefix = `arn:aws:secretsmanager:${region}:${accountId}:secret:`;
  const name = (input.Name ?? input.SecretId ?? '').replace(prefix, '');
  if (action === 'CreateSecret') secrets.set(name, []);
  const versions = secrets.get(name);
  if (versions === undefined) return secretsManagerError('ResourceNotFoundException', `${action} ${name}`);

  const secret = { ARN: `${prefix}${name}`, Name: name };
  const stagesOf = (version: SecretVersion) => {
    if (version === versions.at(-1)) return ['AWSCURRENT'];
    return version === versions.at(-2) ? ['AWSPREVIOUS'] : [];
  };
  switch (action) {
    case 'CreateSecret':
    case 'DescribeSecret':
    case 'GetResourcePolicy':
      return Response.json(secret);
    case 'PutSecretValue': {
      const { ClientRequestToken: id = '', SecretString: value = '' } = input;
      versions.push({ id, value });
      writes.push({ name, value });
      return Response.json({ ...secret, VersionId: id });
    }
    case 'ListSecretVersionIds':
      return Response.json({
        ...secret,
        Versions: versions.map((version) => ({ VersionId: version.id, VersionStages: stagesOf(version) })),
      });
    case 'GetSecretValue': {
      const version = versions.find(({ id }) => id === input.VersionId);
      if (version === undefined) return secretsManagerError('ResourceNotFoundException', `${action} ${name} ${input.VersionId}`);
      return Response.json({ ...secret, VersionId: version.id, SecretString: version.value, VersionStages: stagesOf(version) });
    }
    case 'DeleteSecret':
      secrets.delete(name);
      return Response.json(secret);
    default:
      return secretsManagerError('InvalidAction', action);
  }
};

const xml = (tag: string, content: string): string => `<${tag}>${content}</${tag}>`;
const xmlOf = (values: Readonly<Record<string, string | number | boolean>>): string =>
  Object.entries(values)
    .map(([tag, value]) => xml(tag, String(value)))
    .join('');

const encryption = xmlOf({
  AuthTokenEnabled: true,
  TransitEncryptionEnabled: true,
  TransitEncryptionMode: 'required',
  AtRestEncryptionEnabled: true,
});

const replicationGroup = (id: string): string =>
  xml(
    'ReplicationGroup',
    xmlOf({
      ReplicationGroupId: id,
      Status: 'available',
      AutomaticFailover: 'enabled',
      MultiAZ: 'enabled',
      ClusterEnabled: false,
    }) +
      encryption +
      xml('MemberClusters', xml('ClusterId', `${id}-001`) + xml('ClusterId', `${id}-002`)) +
      xml('NodeGroups', xml('NodeGroup', xml('PrimaryEndpoint', xmlOf({ Address: redisHost, Port: 6379 })))),
  );

const cacheCluster = (id: string): string =>
  xml(
    'CacheCluster',
    xmlOf({ CacheClusterId: id, CacheClusterStatus: 'available', Engine: 'redis', EngineVersion: '7.1.0' }) + encryption,
  );

const elastiCache = (groups: Set<string>, tokens: string[], form: URLSearchParams): Response => {
  const action = form.get('Action') ?? '';
  const id = form.get('ReplicationGroupId') ?? '';
  const token = form.get('AuthToken');
  if (token !== null) tokens.push(token);
  if (action === 'CreateReplicationGroup') groups.add(id);
  const answer = (result: string, status = 200) => new Response(result, { status, headers: { 'content-type': 'text/xml' } });
  const succeeded = (result: string) => answer(xml(`${action}Response`, xml(`${action}Result`, result)));
  switch (action) {
    case 'CreateReplicationGroup':
    case 'ModifyReplicationGroup':
      return succeeded(replicationGroup(id));
    case 'DeleteReplicationGroup':
      groups.delete(id);
      return succeeded(replicationGroup(id));
    case 'DescribeReplicationGroups':
      return groups.has(id)
        ? succeeded(xml('ReplicationGroups', replicationGroup(id)))
        : answer(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'ReplicationGroupNotFoundFault' }))), 404);
    case 'DescribeCacheClusters':
      return succeeded(xml('CacheClusters', cacheCluster(form.get('CacheClusterId') ?? '')));
    case 'ListTagsForResource':
      return succeeded(xml('TagList', ''));
    default:
      return answer(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'InvalidAction', Message: action }))), 400);
  }
};

export const startFakeAws = () => {
  const secrets = new Map<string, SecretVersion[]>();
  const secretWrites: SecretWrite[] = [];
  const groups = new Set<string>();
  const redisTokens: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const [service, action = ''] = (request.headers.get('x-amz-target') ?? '').split('.');
      return service === 'secretsmanager'
        ? secretsManager(secrets, secretWrites, action, (await request.json()) as SecretsManagerInput)
        : elastiCache(groups, redisTokens, new URLSearchParams(await request.text()));
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    writesTo: (name: string): readonly string[] => secretWrites.filter((write) => write.name === name).map(({ value }) => value),
    redisTokens: redisTokens as readonly string[],
    stop: () => server.stop(true),
  };
};
