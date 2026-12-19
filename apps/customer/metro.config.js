// Lets the app import the dependency-free shared package at ../../packages/shared as '@shared'
const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);
const shared = path.resolve(__dirname, '../../packages/shared');
config.watchFolders = [...(config.watchFolders || []), shared];
config.resolver.extraNodeModules = { ...(config.resolver.extraNodeModules || {}), '@shared': shared };
config.resolver.nodeModulesPaths = [path.resolve(__dirname, 'node_modules')];
module.exports = config;
