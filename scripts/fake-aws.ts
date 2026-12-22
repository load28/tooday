const accountId = '111122223333';
const region = 'ap-northeast-2';
const redisHost = 'redis.example.com';
const databaseHost = 'db.example.com';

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

const xmlResponse = (body: string, status = 200): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/xml' } });

const replicationGroup = (id: string): string =>
  xml(
    'ReplicationGroup',
    xmlOf({
      ReplicationGroupId: id,
      Status: 'available',
      AutomaticFailover: 'enabled',
      MultiAZ: 'enabled',
      ClusterEnabled: false,
      AuthTokenEnabled: true,
      TransitEncryptionEnabled: true,
      TransitEncryptionMode: 'required',
      AtRestEncryptionEnabled: true,
    }) +
      xml('MemberClusters', xml('ClusterId', `${id}-001`) + xml('ClusterId', `${id}-002`)) +
      xml('NodeGroups', xml('NodeGroup', xml('PrimaryEndpoint', xmlOf({ Address: redisHost, Port: 6379 })))),
  );

const acceptedTokens = (tokens: readonly string[], added: string, strategy: string | null): readonly string[] =>
  strategy === 'SET' ? [added] : [...tokens, added].slice(-2);

const elastiCache = (groups: Set<string>, tokens: string[], form: URLSearchParams): Response => {
  const action = form.get('Action') ?? '';
  const id = form.get('ReplicationGroupId') ?? '';
  const token = form.get('AuthToken');
  if (token !== null) tokens.splice(0, tokens.length, ...acceptedTokens(tokens, token, form.get('AuthTokenUpdateStrategy')));
  if (action === 'CreateReplicationGroup') groups.add(id);
  const succeeded = (result: string) => xmlResponse(xml(`${action}Response`, xml(`${action}Result`, result)));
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
        : xmlResponse(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'ReplicationGroupNotFoundFault' }))), 404);
    default:
      return xmlResponse(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'InvalidAction', Message: action }))), 400);
  }
};

const dbInstance = (settings: ReadonlyMap<string, string>): string => {
  const setting = (name: string) => settings.get(name) ?? '';
  return xml(
    'DBInstance',
    [...settings].map(([name, value]) => (name.includes('.') || name === 'MasterUserPassword' ? '' : xml(name, value))).join('') +
      xmlOf({
        DbiResourceId: 'db-TESTRESOURCEID',
        DBInstanceStatus: 'available',
        PerformanceInsightsEnabled: setting('EnablePerformanceInsights'),
      }) +
      xml('Endpoint', xmlOf({ Address: databaseHost, Port: 5432 })) +
      xml('DBSubnetGroup', xmlOf({ DBSubnetGroupName: setting('DBSubnetGroupName') })) +
      xml(
        'DBParameterGroups',
        xml(
          'DBParameterGroup',
          xmlOf({ DBParameterGroupName: setting('DBParameterGroupName'), ParameterApplyStatus: 'in-sync' }),
        ),
      ) +
      xml(
        'VpcSecurityGroups',
        xml(
          'VpcSecurityGroupMembership',
          xmlOf({ VpcSecurityGroupId: setting('VpcSecurityGroupIds.VpcSecurityGroupId.1'), Status: 'active' }),
        ),
      ),
  );
};

const rds = (settings: Map<string, string>, passwords: string[], form: URLSearchParams): Response => {
  const action = form.get('Action') ?? '';
  const password = form.get('MasterUserPassword');
  const succeeded = (result: string) => xmlResponse(xml(`${action}Response`, xml(`${action}Result`, result)));
  const notFound = xmlResponse(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'DBInstanceNotFound' }))), 404);
  if (password !== null) passwords.push(password);
  switch (action) {
    case 'CreateDBInstance':
    case 'ModifyDBInstance':
      for (const [name, value] of form) settings.set(name, value);
      return succeeded(dbInstance(settings));
    case 'DescribeDBInstances':
      return settings.size > 0 ? succeeded(xml('DBInstances', dbInstance(settings))) : notFound;
    case 'DeleteDBInstance':
      return notFound;
    default:
      return xmlResponse(xml('ErrorResponse', xml('Error', xmlOf({ Code: 'InvalidAction', Message: action }))), 400);
  }
};

const signedService = (request: Request): string | undefined =>
  /\/([a-z]+)\/aws4_request/.exec(request.headers.get('authorization') ?? '')?.[1];

export const startFakeAws = () => {
  const secrets = new Map<string, SecretVersion[]>();
  const secretWrites: SecretWrite[] = [];
  const groups = new Set<string>();
  const redisTokens: string[] = [];
  const databaseSettings = new Map<string, string>();
  const ownerPasswords: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      switch (signedService(request)) {
        case 'secretsmanager': {
          const action = request.headers.get('x-amz-target')?.split('.')[1] ?? '';
          return secretsManager(secrets, secretWrites, action, (await request.json()) as SecretsManagerInput);
        }
        case 'elasticache':
          return elastiCache(groups, redisTokens, new URLSearchParams(await request.text()));
        case 'rds':
          return rds(databaseSettings, ownerPasswords, new URLSearchParams(await request.text()));
        default:
          return new Response(`모르는 서비스: ${request.headers.get('authorization')}`, { status: 400 });
      }
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    writesTo: (name: string): readonly string[] => secretWrites.filter((write) => write.name === name).map(({ value }) => value),
    redisTokens: redisTokens as readonly string[],
    ownerPasswords: ownerPasswords as readonly string[],
    stop: () => server.stop(true),
  };
};
